import { BadRequestException, Injectable, ServiceUnavailableException } from '@nestjs/common'
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import { randomUUID } from 'node:crypto'
import { detectImageFormat, matchesMimeType, QcEvidenceFile } from '../qc/qc-evidence-storage.service'

const MAX_IMAGE_BYTES = 10 * 1024 * 1024
const SIGNED_URL_TTL_SECONDS = 60 * 60

@Injectable()
export class DoorVariantImageStorageService {
  private client?: S3Client
  private bucketName?: string

  /** Upload ảnh biến thể lên S3/B2, trả về object key */
  async upload(file: QcEvidenceFile, uploaderId: string): Promise<string> {
    if (!file?.buffer?.length || file.size > MAX_IMAGE_BYTES || file.buffer.length > MAX_IMAGE_BYTES) {
      throw new BadRequestException('Ảnh không hợp lệ hoặc vượt quá giới hạn 10 MB.')
    }

    const format = detectImageFormat(file.buffer)
    if (!format || !matchesMimeType(format.contentType, file.mimetype)) {
      throw new BadRequestException('Chỉ chấp nhận ảnh JPEG, PNG hoặc WebP hợp lệ.')
    }

    const { client, bucketName } = this.getConfiguration()
    const key = `door-variants/${randomUUID()}.${format.extension}`

    await client.send(
      new PutObjectCommand({
        Bucket: bucketName,
        Key: key,
        Body: file.buffer,
        ContentLength: file.size,
        ContentType: format.contentType,
        Metadata: { purpose: 'door-variant', uploaderid: uploaderId },
      }),
    )

    return key
  }

  /** Tạo signed URL xem ảnh (hết hạn sau 1 giờ) */
  async createDownloadUrl(key: string): Promise<string> {
    const { client, bucketName } = this.getConfiguration()
    return getSignedUrl(client, new GetObjectCommand({ Bucket: bucketName, Key: key }), {
      expiresIn: SIGNED_URL_TTL_SECONDS,
    })
  }

  /** Xóa ảnh (best-effort, không làm fail luồng chính) */
  async delete(key?: string | null): Promise<void> {
    if (!key) return
    try {
      const { client, bucketName } = this.getConfiguration()
      await client.send(new DeleteObjectCommand({ Bucket: bucketName, Key: key }))
    } catch {
      // bỏ qua
    }
  }

  private getConfiguration(): { client: S3Client; bucketName: string } {
    if (this.client && this.bucketName) {
      return { client: this.client, bucketName: this.bucketName }
    }

    const endpoint = process.env.S3_ENDPOINT
    const accessKeyId = process.env.S3_ACCESS_KEY_ID
    const secretAccessKey = process.env.S3_SECRET_ACCESS_KEY
    const bucketName = process.env.S3_BUCKET_NAME
    if (!endpoint || !accessKeyId || !secretAccessKey || !bucketName) {
      throw new ServiceUnavailableException('Thiếu cấu hình S3/B2 trong backend.')
    }

    const endpointRegion = endpoint.match(/s3[.-]([a-z0-9-]+)\.backblazeb2\.com/i)?.[1]
    this.client = new S3Client({
      endpoint: endpoint.startsWith('http') ? endpoint : `https://${endpoint}`,
      region: process.env.S3_REGION || endpointRegion || 'us-east-1',
      forcePathStyle: true,
      credentials: { accessKeyId, secretAccessKey },
    })
    this.bucketName = bucketName
    return { client: this.client, bucketName }
  }
}
