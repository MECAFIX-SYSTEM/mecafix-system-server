import { BadRequestException } from '@nestjs/common'
import { describe, expect, it } from '@jest/globals'
import { QcEvidenceCategory } from '../dto/qc-evidence-category.enum'
import { QcEvidenceStorageService } from '../qc-evidence-storage.service'

describe('QcEvidenceStorageService', () => {
  const storage = new QcEvidenceStorageService()

  it('rejects files that are not real supported image formats', async () => {
    await expect(
      storage.upload(
        'project-1',
        QcEvidenceCategory.CUTTING,
        { buffer: Buffer.from('not an image'), mimetype: 'image/jpeg', size: 12 },
        'qc-user-1',
      ),
    ).rejects.toThrow(BadRequestException)
  })

  it('rejects evidence keys outside the project and inspection category', async () => {
    await expect(
      storage.assertEvidenceKeys('project-1', QcEvidenceCategory.CUTTING, ['projects/project-2/qc/cutting/image.jpg']),
    ).rejects.toThrow(BadRequestException)
  })

  it('rejects download keys from another project', async () => {
    await expect(storage.createDownloadUrl('project-1', 'projects/project-2/qc/glass/image.jpg')).rejects.toThrow(
      BadRequestException,
    )
  })
})
