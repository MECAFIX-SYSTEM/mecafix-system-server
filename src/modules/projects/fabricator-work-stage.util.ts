import { ProjectStatus, TaskStatus } from '@prisma/client'
import { FabricatorWorkStage } from './dto/fabricator-work-stage.enum'

export interface FabricatorWorkProgress {
  totalProfileTypes: number
  inspectedProfileTypes: number
  materialQcPassedProfileTypes: number
  materialQcRejectedProfileTypes: number
  totalCutItems: number
  cutItemsCompleted: number
  cutItemsQcPassed: number
}

export function getFabricatorWorkStage(
  taskStatus: TaskStatus,
  projectStatus: ProjectStatus,
  progress: FabricatorWorkProgress,
): FabricatorWorkStage {
  if (taskStatus === TaskStatus.CANCELLED) return FabricatorWorkStage.CANCELLED
  if (taskStatus === TaskStatus.DONE) return FabricatorWorkStage.DONE
  if (taskStatus === TaskStatus.REWORK) return FabricatorWorkStage.REWORK
  if (taskStatus === TaskStatus.TODO) return FabricatorWorkStage.NOT_STARTED

  if (projectStatus === ProjectStatus.QUOTED) {
    if (progress.materialQcRejectedProfileTypes > 0) {
      return FabricatorWorkStage.REWORKING_MATERIAL_INSPECTION
    }
    if (progress.totalProfileTypes > 0 && progress.inspectedProfileTypes === progress.totalProfileTypes) {
      if (progress.materialQcPassedProfileTypes === progress.totalProfileTypes) {
        return FabricatorWorkStage.WAITING_PRODUCTION_CONFIRMATION
      }
      return FabricatorWorkStage.WAITING_MATERIAL_QC
    }
    return FabricatorWorkStage.INSPECTING_ALUMINUM
  }

  if (projectStatus === ProjectStatus.PRODUCTION_CONFIRMED) {
    if (progress.totalCutItems === 0) return FabricatorWorkStage.CUTTING_ALUMINUM
    if (progress.cutItemsCompleted < progress.totalCutItems) return FabricatorWorkStage.CUTTING_ALUMINUM
    if (progress.cutItemsQcPassed < progress.totalCutItems) return FabricatorWorkStage.WAITING_CUTTING_QC
    return FabricatorWorkStage.WAITING_FINAL_CUTTING_QC
  }

  return taskStatus === TaskStatus.IN_PROGRESS ? FabricatorWorkStage.DONE : FabricatorWorkStage.NOT_STARTED
}
