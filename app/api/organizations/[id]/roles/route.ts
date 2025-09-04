import { type NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { getRolesByOrganization, createRole } from "@/lib/database/roles"
import { authorizeOrgAdmin, HttpError } from "@/lib/tenant"

export async function GET(request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const organizationId = params.id
    await authorizeOrgAdmin(request, organizationId) // enforce admin-only access per org

    const roles = await getRolesByOrganization(organizationId)
    return NextResponse.json(roles)
  } catch (error: any) {
    const status = error instanceof HttpError ? error.status : 500 // map HttpError to status
    const message = error?.message || "Failed to fetch roles"
    console.error("[roles.GET] Error:", error)
    return NextResponse.json({ error: message }, { status })
  }
}

export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const organizationId = params.id
    await authorizeOrgAdmin(request, organizationId) // enforce admin-only access per org

    const data = await request.json()
    if (!data?.name) {
      return NextResponse.json({ error: "Role name is required" }, { status: 400 })
    }

    const organization = await prisma.organization.findUnique({ where: { id: organizationId } })
    if (!organization) {
      return NextResponse.json({ error: `Organization with id ${organizationId} not found` }, { status: 404 })
    }

    const role = await createRole({ ...data, organizationId })
    return NextResponse.json(role, { status: 201 })
  } catch (error: any) {
    const status = error instanceof HttpError ? error.status : 500
    const message = error?.message || "Failed to create role"
    console.error("[roles.POST] Error:", error)
    return NextResponse.json({ error: message }, { status })
  }
}
