/* eslint-disable @typescript-eslint/no-unsafe-argument */
import { ConflictException, NotFoundException } from '@nestjs/common'
import { beforeEach, describe, expect, it, jest } from '@jest/globals'
import { PrismaService } from '../../../database/prisma.service'
import { DoorVariantsService } from '../door-variants.service'

describe('DoorVariantsService.remove', () => {
  const deleteMany = jest.fn<(...args: unknown[]) => Promise<{ count: number }>>()
  const findUnique = jest.fn<(...args: unknown[]) => Promise<unknown>>()
  const prisma = {
    doorVariantRule: { deleteMany, findUnique },
  }
  const imageStorage = {
    delete: jest.fn<(...args: unknown[]) => Promise<void>>().mockResolvedValue(undefined),
  }
  const service = new DoorVariantsService(prisma as unknown as PrismaService, imageStorage as any)

  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('deletes the variant only when it has no associated doors', async () => {
    findUnique.mockResolvedValueOnce({ imageKey: 'img-1' })
    deleteMany.mockResolvedValue({ count: 1 })

    await expect(service.remove('variant-1')).resolves.toEqual({ message: 'Đã xóa hoàn toàn quy tắc biến thể' })
    expect(deleteMany).toHaveBeenCalledWith({
      where: { id: 'variant-1', doors: { none: {} } },
    })
    expect(imageStorage.delete).toHaveBeenCalledWith('img-1')
  })

  it('rejects deletion and reports the number of associated doors', async () => {
    deleteMany.mockResolvedValue({ count: 0 })
    findUnique.mockResolvedValue({ name: 'DOOR_2P_OUT', _count: { doors: 2 } })

    await expect(service.remove('variant-1')).rejects.toThrow(ConflictException)
    expect(findUnique).toHaveBeenCalledWith({
      where: { id: 'variant-1' },
      select: { name: true, _count: { select: { doors: true } } },
    })
  })

  it('returns not found when no variant was deleted because the ID does not exist', async () => {
    deleteMany.mockResolvedValue({ count: 0 })
    findUnique.mockResolvedValue(null)

    await expect(service.remove('missing-variant')).rejects.toThrow(NotFoundException)
  })
})
