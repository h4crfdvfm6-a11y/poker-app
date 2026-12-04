import type { ReactNode } from "react";
import "./admin.css";

/** Admin pages: clean, ordinary system font (no display fonts). */
export default function AdminLayout({ children }: { children: ReactNode }) {
  return <div className="admin-plain">{children}</div>;
}
