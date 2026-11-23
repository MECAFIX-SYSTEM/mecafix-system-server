import { BadRequestException, Injectable, ServiceUnavailableException } from '@nestjs/common'
import { GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import { randomUUID } from 'node:crypto'
import { QcEvidenceCategory } from './dto/qc-evidence-category.enum'

const MAX_IMAGE_BYTES = 10 * 1024 * 1024
const SIGNED_URL_TTL_SECONDS = 5 * 60

export interface QcEvidenceFile {
  buffer: Buffer
  mimetype: string
  size: number
}

export interface ImageFormat {
  contentType: string
  extension: string
}

@Injectable()
export class QcEvidenceStorageService {
  private client?: S3Client
  private bucketName?: string

  async upload(
    projectId: string,
    category: QcEvidenceCategory,
    file: QcEvidenceFile,
    uploaderId: string,
  ): Promise<{ key: string; contentType: string; size: number }> {
    if (!file?.buffer?.length || file.size > MAX_IMAGE_BYTES || file.buffer.length > MAX_IMAGE_BYTES) {
      throw new BadRequestException('Ảnh không hợp lệ hoặc vượt quá giới hạn 10 MB.')
    }

    const format = detectImageFormat(file.buffer)
    if (!format || !matchesMimeType(format.contentType, file.mimetype)) {
      throw new BadRequestException('Chỉ chấp nhận ảnh JPEG, PNG hoặc WebP hợp lệ.')
    }

    const { client, bucketName } = this.getConfiguration()
    const key = `projects/${projectId}/qc/${category}/${randomUUID()}.${format.extension}`

    await client.send(
      new PutObjectCommand({
        Bucket: bucketName,
        Key: key,
        Body: file.buffer,
        ContentLength: file.size,
        ContentType: format.contentType,
        Metadata: {
          projectid: projectId,
          category,
          uploaderid: uploaderId,
        },
      }),
    )

    return { key, contentType: format.contentType, size: file.size }
  }

  async assertEvidenceKeys(projectId: string, category: QcEvidenceCategory, keys: string[]): Promise<void> {
    if (keys.length === 0) return
    const expectedPrefix = `projects/${projectId}/qc/${category}/`
    const uniqueKeys = new Set(keys)
    for (const key of uniqueKeys) {
      if (!key.startsWith(expectedPrefix) || key.includes('..')) {
        throw new BadRequestException('Ảnh minh chứng không thuộc project hoặc công đoạn QC này.')
      }
    }

    const { client, bucketName } = this.getConfiguration()
    for (const key of uniqueKeys) {
      const object = await client.send(new HeadObjectCommand({ Bucket: bucketName, Key: key }))
      if (object.Metadata?.projectid !== projectId || object.Metadata?.category !== String(category)) {
        throw new BadRequestException('Không xác minh được ảnh minh chứng trên kho B2.')
      }
    }
  }

  async createDownloadUrl(projectId: string, key: string): Promise<string> {
    const expectedPrefix = `projects/${projectId}/qc/`
    if (!key.startsWith(expectedPrefix) || key.includes('..')) {
      throw new BadRequestException('Ảnh không thuộc project này.')
    }

    const { client, bucketName } = this.getConfiguration()
    const object = await client.send(new HeadObjectCommand({ Bucket: bucketName, Key: key }))
    if (object.Metadata?.projectid !== projectId || !object.Metadata.category) {
      throw new BadRequestException('Không xác minh được ảnh minh chứng trên kho B2.')
    }

    return getSignedUrl(client, new GetObjectCommand({ Bucket: bucketName, Key: key }), {
      expiresIn: SIGNED_URL_TTL_SECONDS,
    })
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

export function detectImageFormat(buffer: Buffer): ImageFormat | undefined {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { contentType: 'image/jpeg', extension: 'jpg' }
  }
  if (
    buffer.length >= 8 &&
    buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  ) {
    return { contentType: 'image/png', extension: 'png' }
  }
  if (buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') {
    return { contentType: 'image/webp', extension: 'webp' }
  }
}

export function matchesMimeType(detectedType: string, declaredType: string): boolean {
  return declaredType === detectedType || (detectedType === 'image/jpeg' && declaredType === 'image/jpg')
}
