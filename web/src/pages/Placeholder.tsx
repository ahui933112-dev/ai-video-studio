import { Navigate } from 'react-router-dom';
import { Hammer } from 'lucide-react';
import type { NavItem } from '../nav';
import { Badge, EmptyState, PageHeader } from '../components/ui';

export default function Placeholder({ item }: { item?: NavItem }) {
  if (!item) return <Navigate to="/" replace />;
  return (
    <div className="fade-up">
      <PageHeader title={item.label} subtitle={item.blurb} actions={<Badge tone="warn">ยังไม่ได้พัฒนา · Phase {item.phase}</Badge>} />
      <EmptyState
        icon={Hammer}
        title="ฟังก์ชันนี้ยังไม่ถูกพัฒนา"
        text={`จะพัฒนาใน Phase ${item.phase} ตามแผน เมนูนี้แสดงไว้เพื่อให้เห็นภาพรวมของระบบ และยังไม่มีการทำงานหรือข้อมูลจำลองใด ๆ`}
      />
    </div>
  );
}
