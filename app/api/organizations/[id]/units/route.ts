import { type NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { authorizeOrgAdmin, HttpError } from "@/lib/tenant"

export async function GET(request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const organizationId = params.id
    await authorizeOrgAdmin(request, organizationId)

    const organization = await prisma.organization.findUnique({
      where: { id: organizationId },
    })
    if (!organization) {
      return NextResponse.json({ error: `Organization with id ${organizationId} not found` }, { status: 404 })
    }

    const units = await prisma.organizationUnit.findMany({
      where: {
        organizationId,
      },
      include: {
        unitRoles: { include: { role: true } },
        userAssignments: { include: { user: true, role: true } },
        children: {
          include: {
            unitRoles: { include: { role: true } },
            userAssignments: { include: { user: true, role: true } },
          },
        },
      },
      orderBy: [{ level: "asc" }, { sortOrder: "asc" }, { name: "asc" }],
    })

    const buildHierarchy = (units: any[], parentId: string | null = null): any[] => {
      return units
        .filter((u) => u.parentId === parentId)
        .map((u) => ({
          ...u,
          children: buildHierarchy(units, u.id),
          assignedRoles: u.unitRoles?.map((ur: any) => ur.roleId) || [],
          assignedUsers: u.userAssignments?.map((ua: any) => ({ userId: ua.userId, roleId: ua.roleId })) || [],
        }))
    }

    return NextResponse.json(buildHierarchy(units))
  } catch (error: any) {
    const status = error instanceof HttpError ? error.status : 500
    const message = error?.message || "Failed to fetch organization units"
    console.error("[units.GET] Error:", error)
    return NextResponse.json({ error: message }, { status })
  }
}

export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const organizationId = params.id
    await authorizeOrgAdmin(request, organizationId)

    const { name, description, parentId, assignedRoles, assignedUsers } = await request.json()

    const organization = await prisma.organization.findUnique({
      where: { id: organizationId },
    })
    if (!organization) {
      return NextResponse.json({ error: `Organization with id ${organizationId} not found` }, { status: 404 })
    }

    let level = 0
    if (parentId) {
      const parent = await prisma.organizationUnit.findUnique({ where: { id: parentId } })
      if (!parent) {
        return NextResponse.json({ error: `Parent unit with id ${parentId} not found` }, { status: 404 })
      }
      level = parent.level + 1
    }

    const unit = await prisma.organizationUnit.create({
      data: {
        name,
        description: description || "",
        organizationId,
        parentId,
        level,
      },
    })

    if (assignedRoles?.length) {
      const roles = await prisma.role.findMany({ where: { id: { in: assignedRoles } } })
      if (roles.length !== assignedRoles.length) {
        return NextResponse.json({ error: "One or more role IDs are invalid" }, { status: 400 })
      }
      await Promise.all(
        assignedRoles.map((roleId: string) => prisma.unitRoleAssignment.create({ data: { unitId: unit.id, roleId } })),
      )
    }

    if (assignedUsers?.length) {
      const userIds = assignedUsers.map((x: { userId: string }) => x.userId)
      const roleIds = assignedUsers.map((x: { roleId: string }) => x.roleId)
      const users = await prisma.user.findMany({ where: { id: { in: userIds } } })
      const roles = await prisma.role.findMany({ where: { id: { in: roleIds } } })
      if (users.length !== userIds.length || roles.length !== roleIds.length) {
        return NextResponse.json({ error: "One or more user or role IDs are invalid" }, { status: 400 })
      }
      await Promise.all(
        assignedUsers.map((a: { userId: string; roleId: string }) =>
          prisma.userUnitAssignment.create({
            data: { userId: a.userId, unitId: unit.id, roleId: a.roleId },
          }),
        ),
      )
    }

    const createdUnit = await prisma.organizationUnit.findUnique({
      where: { id: unit.id },
      include: {
        unitRoles: { include: { role: true } },
        userAssignments: { include: { user: true, role: true } },
        children: true,
      },
    })

    return NextResponse.json(createdUnit)
  } catch (error: any) {
    const status = error instanceof HttpError ? error.status : 500
    let message = "Failed to create organization unit"
    if (error.code === "P2003") {
      message = `Foreign key constraint failed: ${error.meta?.field_name || "unknown field"}`
      return NextResponse.json({ error: message }, { status: 400 })
    }
    console.error("[units.POST] Error:", error)
    return NextResponse.json({ error: message }, { status })
  }
}
