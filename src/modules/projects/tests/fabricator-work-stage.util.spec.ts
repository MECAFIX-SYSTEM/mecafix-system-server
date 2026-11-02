import { ProjectStatus, TaskStatus } from '@prisma/client'
import { describe, expect, it } from '@jest/globals'
import { FabricatorWorkStage } from '../dto/fabricator-work-stage.enum'
import { FabricatorWorkProgress, getFabricatorWorkStage } from '../fabricator-work-stage.util'

const emptyProgress: FabricatorWorkProgress = {
  totalProfileTypes: 0,
  inspectedProfileTypes: 0,
  materialQcPassedProfileTypes: 0,
  materialQcRejectedProfileTypes: 0,
  totalCutItems: 0,
  cutItemsCompleted: 0,
  cutItemsQcPassed: 0,
}

describe('getFabricatorWorkStage', () => {
  it('shows aluminum inspection and its QC/rework stages while the project is quoted', () => {
    expect(getFabricatorWorkStage(TaskStatus.IN_PROGRESS, ProjectStatus.QUOTED, emptyProgress)).toBe(
      FabricatorWorkStage.INSPECTING_ALUMINUM,
    )
    expect(
      getFabricatorWorkStage(TaskStatus.IN_PROGRESS, ProjectStatus.QUOTED, {
        ...emptyProgress,
        totalProfileTypes: 2,
        inspectedProfileTypes: 2,
        materialQcPassedProfileTypes: 1,
      }),
    ).toBe(FabricatorWorkStage.WAITING_MATERIAL_QC)
    expect(
      getFabricatorWorkStage(TaskStatus.IN_PROGRESS, ProjectStatus.QUOTED, {
        ...emptyProgress,
        totalProfileTypes: 2,
        inspectedProfileTypes: 2,
        materialQcRejectedProfileTypes: 1,
      }),
    ).toBe(FabricatorWorkStage.REWORKING_MATERIAL_INSPECTION)
    expect(
      getFabricatorWorkStage(TaskStatus.IN_PROGRESS, ProjectStatus.QUOTED, {
        ...emptyProgress,
        totalProfileTypes: 2,
        inspectedProfileTypes: 2,
        materialQcPassedProfileTypes: 2,
      }),
    ).toBe(FabricatorWorkStage.WAITING_PRODUCTION_CONFIRMATION)
  })

  it('shows cutting, item QC, and final QC stages after production is confirmed', () => {
    expect(
      getFabricatorWorkStage(TaskStatus.IN_PROGRESS, ProjectStatus.PRODUCTION_CONFIRMED, {
        ...emptyProgress,
        totalCutItems: 2,
      }),
    ).toBe(FabricatorWorkStage.CUTTING_ALUMINUM)
    expect(
      getFabricatorWorkStage(TaskStatus.IN_PROGRESS, ProjectStatus.PRODUCTION_CONFIRMED, {
        ...emptyProgress,
        totalCutItems: 2,
        cutItemsCompleted: 2,
      }),
    ).toBe(FabricatorWorkStage.WAITING_CUTTING_QC)
    expect(
      getFabricatorWorkStage(TaskStatus.IN_PROGRESS, ProjectStatus.PRODUCTION_CONFIRMED, {
        ...emptyProgress,
        totalCutItems: 2,
        cutItemsCompleted: 2,
        cutItemsQcPassed: 2,
      }),
    ).toBe(FabricatorWorkStage.WAITING_FINAL_CUTTING_QC)
  })

  it('keeps task lifecycle statuses ahead of the derived project stage', () => {
    expect(getFabricatorWorkStage(TaskStatus.TODO, ProjectStatus.QUOTED, emptyProgress)).toBe(
      FabricatorWorkStage.NOT_STARTED,
    )
    expect(getFabricatorWorkStage(TaskStatus.REWORK, ProjectStatus.PRODUCTION_CONFIRMED, emptyProgress)).toBe(
      FabricatorWorkStage.REWORK,
    )
    expect(getFabricatorWorkStage(TaskStatus.DONE, ProjectStatus.MANUFACTURING, emptyProgress)).toBe(
      FabricatorWorkStage.DONE,
    )
    expect(getFabricatorWorkStage(TaskStatus.CANCELLED, ProjectStatus.QUOTED, emptyProgress)).toBe(
      FabricatorWorkStage.CANCELLED,
    )
  })
})
