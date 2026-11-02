export enum FabricatorWorkStage {
  NOT_STARTED = 'NOT_STARTED',
  INSPECTING_ALUMINUM = 'INSPECTING_ALUMINUM',
  WAITING_MATERIAL_QC = 'WAITING_MATERIAL_QC',
  REWORKING_MATERIAL_INSPECTION = 'REWORKING_MATERIAL_INSPECTION',
  WAITING_PRODUCTION_CONFIRMATION = 'WAITING_PRODUCTION_CONFIRMATION',
  CUTTING_ALUMINUM = 'CUTTING_ALUMINUM',
  WAITING_CUTTING_QC = 'WAITING_CUTTING_QC',
  WAITING_FINAL_CUTTING_QC = 'WAITING_FINAL_CUTTING_QC',
  REWORK = 'REWORK',
  DONE = 'DONE',
  CANCELLED = 'CANCELLED',
}

export const FABRICATOR_WORK_STAGE_LABELS: Record<FabricatorWorkStage, string> = {
  [FabricatorWorkStage.NOT_STARTED]: 'Chưa bắt đầu',
  [FabricatorWorkStage.INSPECTING_ALUMINUM]: 'Đang kiểm tra nhôm',
  [FabricatorWorkStage.WAITING_MATERIAL_QC]: 'Chờ QC nhôm',
  [FabricatorWorkStage.REWORKING_MATERIAL_INSPECTION]: 'Cần kiểm tra lại nhôm',
  [FabricatorWorkStage.WAITING_PRODUCTION_CONFIRMATION]: 'Chờ chủ xưởng chốt sản xuất',
  [FabricatorWorkStage.CUTTING_ALUMINUM]: 'Đang cắt nhôm',
  [FabricatorWorkStage.WAITING_CUTTING_QC]: 'Chờ QC từng thanh',
  [FabricatorWorkStage.WAITING_FINAL_CUTTING_QC]: 'Chờ QC chốt công đoạn cắt',
  [FabricatorWorkStage.REWORK]: 'Cần làm lại công đoạn',
  [FabricatorWorkStage.DONE]: 'Hoàn thành',
  [FabricatorWorkStage.CANCELLED]: 'Đã hủy',
}
