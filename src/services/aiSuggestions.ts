import type { Role } from '@/types'

/**
 * The AI page's starter buttons. `steps` ones ask step by step in the app; the others are answered from the app's own
 * data (demoAnswer), so they work at once and do not depend on Gemini. Only typed questions go to the AI.
 */
export type Suggestion = { label: string; q: string; steps?: 'mark' | 'create' | 'person' | 'assign' }

export function suggestionsFor(role: Role | undefined): Suggestion[] {
  const isSuper = role === 'SUPER_ADMIN', readOnly = role === 'BRANCH_SECRETARY'
  const mine = isSuper ? '' : ' của ngành mình'
  const list: (Suggestion & { hide?: boolean })[] = [
    { label: '📅 Hôm nay có gì?', q: `Hôm nay có lịch gì${mine}? Ghi giờ và người phụ trách` },
    { label: '🗓️ Lịch tuần sau', q: `Tuần sau có những lịch gì${mine}? Nhóm theo ngày, ghi giờ và người phụ trách` },
    { label: '📋 Soạn tin tuần này', q: `Soạn tin nhắn lịch tuần này${mine} để gửi nhóm` },
    // Công tác and meetings are marked by Ban điều hành; a leader marks the branch's own schedules
    { label: '✅ Điểm danh nhanh', q: '', steps: 'mark', hide: !isSuper },
    { label: '🛠️ Tạo công tác', q: '', steps: 'create', hide: !isSuper },
    { label: '📋 Chưa điểm danh', q: isSuper ? 'Còn những buổi nào (lịch, công tác, họp) chưa điểm danh?' : 'Còn lịch nào của ngành mình chưa điểm danh?', hide: readOnly },
    { label: '🏆 Ai siêng nhất?', q: `Tháng này ai siêng năng nhất${mine}? Soạn tin khen ngắn để gửi nhóm` },
    { label: '⚠️ Ai vắng nhiều?', q: `Tháng này ai vắng công tác nhiều${mine}?`, hide: readOnly },
    { label: '👤 Xem một người', q: '', steps: 'person', hide: readOnly },
    { label: '🙋 Xếp người', q: '', steps: 'assign', hide: readOnly },
    { label: '🍜 Ăn sáng CN?', q: 'Chủ nhật này ăn sáng món gì? Món nào đang dẫn, ngành nào chưa chọn món?' },
    { label: '📥 Xuất Excel', q: 'Xuất Excel báo cáo ở đâu?', hide: !isSuper },
    { label: '📁 Họp tháng', q: isSuper ? 'Làm sao tạo buổi họp tháng?' : 'Xem tài liệu họp tháng ở đâu?', hide: readOnly },
    { label: '🔔 Nhắc việc', q: 'Làm sao bật thông báo nhắc việc trên điện thoại?' },
    { label: '📖 Hướng dẫn', q: readOnly ? 'Làm sao để check-in?' : 'Làm sao tạo lịch phân công?' },
  ]
  return list.filter(s => !s.hide).map(({ hide: _, ...s }) => s)
}
