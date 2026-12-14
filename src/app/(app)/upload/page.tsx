import { redirect } from "next/navigation";

import {
  assertUploader,
  ForbiddenError,
  UnauthorizedError,
} from "@/lib/session";

import { uploadQuotaEnabled } from "@/lib/request-budget";
import UploadForm from "./upload-form";

export const dynamic = "force-dynamic";

export default async function UploadPage() {
  try {
    await assertUploader();
  } catch (error) {
    if (error instanceof UnauthorizedError) redirect("/login");
    if (error instanceof ForbiddenError) redirect("/games");
    throw error;
  }
  return <UploadForm quotaEnabled={uploadQuotaEnabled()} />;
}
