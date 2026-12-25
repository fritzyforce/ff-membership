import type { Metadata } from "next";

import { AdminManualDuesView } from "@/components/views/admin-manual-dues-view";

export const metadata: Metadata = { title: "Update Kas Manual" };

export default function Page() {
  return <AdminManualDuesView />;
}
