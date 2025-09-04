import { type NextRequest, NextResponse } from "next/server"
import { authorizeOrgAdmin, HttpError } from "@/lib/tenant"
import { getPermissions } from "@/lib/database/permissions" // your get-permissions-X6Is5.ts exported names may differ

export async function GET(request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const organizationId = params.id
    await authorizeOrgAdmin(request, organizationId) // enforce admin-only access per org
    const permissions = await getPermissions(organizationId)
    return NextResponse.json(permissions)
  } catch (error: any) {
    const status = error instanceof HttpError ? error.status : 500
    const message = error?.message || "Failed to fetch permissions"
    console.error("[permissions.GET] Error:", error)
    return NextResponse.json({ error: message }, { status })
  }
}
