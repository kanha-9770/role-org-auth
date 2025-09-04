import { type NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { authorizeOrgAdmin, HttpError } from "@/lib/tenant"

export async function GET(request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const unitId = params.id
    const unit = await prisma.organizationUnit.findUnique({
      where: { id: unitId },
      select: { id: true, organizationId: true },
    })
    if (!unit) {
      return NextResponse.json({ error: "Unit not found" }, { status: 404 })
    }
    await authorizeOrgAdmin(request, unit.organizationId)

    const full = await prisma.organizationUnit.findUnique({
      where: { id: unitId },
      include: {
        parent: true,
        children: true,
        unitRoles: { include: { role: true } },
        userAssignments: { include: { user: true, role: true } },
      },
    })

    return NextResponse.json(full)
  } catch (error: any) {
    const status = error instanceof HttpError ? error.status : 500
    const message = error?.message || "Failed to fetch unit"
    console.error("[unit.GET] Error:", error)
    return NextResponse.json({ error: message }, { status })
  }
}

export async function PUT(request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const unitId = params.id
    const unit = await prisma.organizationUnit.findUnique({
      where: { id: unitId },
      select: { id: true, organizationId: true },
    })
    if (!unit) {
      return NextResponse.json({ error: "Unit not found" }, { status: 404 })
    }
    await authorizeOrgAdmin(request, unit.organizationId)

    const { name, description, assignedRoles, assignedUsers } = await request.json()

    const result = await prisma.$transaction(async (tx) => {
      const updatedUnit = await tx.organizationUnit.update({
        where: { id: unitId },
        data: { name, description: description || "" },
      })

      if (assignedRoles !== undefined) {
        await tx.unitRoleAssignment.deleteMany({ where: { unitId } })
        if (assignedRoles.length > 0) {
          await Promise.all(
            assignedRoles.map((roleId: string) => tx.unitRoleAssignment.create({ data: { unitId, roleId } })),
          )
        }
      }

      if (assignedUsers !== undefined) {
        await tx.userUnitAssignment.deleteMany({ where: { unitId } })
        if (assignedUsers.length > 0) {
          await Promise.all(
            assignedUsers.map((a: { userId: string; roleId: string }) =>
              tx.userUnitAssignment.create({ data: { userId: a.userId, unitId, roleId: a.roleId } }),
            ),
          )
        }
      }

      return await tx.organizationUnit.findUnique({
        where: { id: unitId },
        include: {
          unitRoles: { include: { role: true } },
          userAssignments: { include: { user: true, role: true } },
          children: true,
          parent: true,
        },
      })
    })

    return NextResponse.json(result)
  } catch (error: any) {
    const status = error instanceof HttpError ? error.status : 500
    const message = error?.message || "Failed to update unit"
    console.error("[unit.PUT] Error:", error)
    return NextResponse.json({ error: message }, { status })
  }
}

export async function DELETE(request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const unitId = params.id
    const unit = await prisma.organizationUnit.findUnique({
      where: { id: unitId },
      select: { id: true, organizationId: true },
    })
    if (!unit) {
      return NextResponse.json({ error: "Unit not found" }, { status: 404 })
    }
    await authorizeOrgAdmin(request, unit.organizationId)

    const deleteUnitRecursively = async (id: string) => {
      const children = await prisma.organizationUnit.findMany({ where: { parentId: id } })
      for (const child of children) {
        await deleteUnitRecursively(child.id)
      }
      await prisma.organizationUnit.delete({ where: { id } })
    }

    await deleteUnitRecursively(unitId)
    return NextResponse.json({ success: true })
  } catch (error: any) {
    const status = error instanceof HttpError ? error.status : 500
    const message = error?.message || "Failed to delete unit"
    console.error("[unit.DELETE] Error:", error)
    return NextResponse.json({ error: message }, { status })
  }
}
