import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

// Helper function for structured logging
const log = (level: string, message: string, meta: object = {}) => {
  console.log(JSON.stringify({
    timestamp: new Date().toISOString(),
    level,
    message,
    ...meta,
  }));
};

// Utility function to create a role (kept as is)
async function createRole(data: {
  name: string;
  description?: string;
  organizationId: string;
  parentId?: string;
  level?: number;
  shareDataWithPeers?: boolean;
  sortOrder?: number;
  isActive?: boolean;
}) {
  log("info", "Creating role", { organizationId: data.organizationId, name: data.name });
  // Check if organization exists
  const organization = await prisma.organization.findUnique({
    where: { id: data.organizationId },
  });
  if (!organization) {
    log("error", "Organization not found", { organizationId: data.organizationId });
    throw new Error(`Organization with id ${data.organizationId} not found`);
  }

  // Validate parentId if provided
  if (data.parentId) {
    const parent = await prisma.role.findUnique({
      where: { id: data.parentId },
    });
    if (!parent) {
      log("error", "Parent role not found", { organizationId: data.organizationId, parentId: data.parentId });
      throw new Error(`Parent role with id ${data.parentId} not found`);
    }
  }

  try {
    const role = await prisma.role.create({
      data: {
        name: data.name,
        description: data.description || "",
        organizationId: data.organizationId,
        parentId: data.parentId,
        level: data.level || 0,
        shareDataWithPeers: data.shareDataWithPeers ?? false,
        sortOrder: data.sortOrder || 0,
        isActive: data.isActive ?? true,
      },
    });
    log("info", "Role created successfully", { roleId: role.id, organizationId: data.organizationId });
    return role;
  } catch (error) {
    log("error", "Failed to create role", { organizationId: data.organizationId, error: (error as Error).message });
    throw new Error("Failed to create role");
  }
}

// Export HTTP method handler for POST
export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  log("info", "Received POST request to create role", { orgId: params.id });
  try {
    const data = await request.json();
    const role = await createRole({
      ...data,
      organizationId: params.id, // Use orgId from URL
    });
    return NextResponse.json(role, { status: 201 });
  } catch (error) {
    log("error", "Error in POST handler", { orgId: params.id, error: (error as Error).message });
    return NextResponse.json({ error: (error as Error).message }, { status: 500 });
  }
}

// Optional: Add GET handler if needed
export async function GET(request: NextRequest, { params }: { params: { id: string } }) {
  log("info", "Received GET request for roles", { orgId: params.id });
  try {
    const roles = await getRolesByOrganization(params.id);
    return NextResponse.json(roles);
  } catch (error) {
    log("error", "Error in GET handler", { orgId: params.id, error: (error as Error).message });
    return NextResponse.json({ error: (error as Error).message }, { status: 500 });
  }
}

// Optional: Add DELETE handler if needed
export async function DELETE(request: NextRequest, { params }: { params: { id: string } }) {
  log("info", "Received DELETE request for role", { orgId: params.id });
  try {
    const { roleId } = await request.json();
    if (!roleId) {
      log("error", "Role ID is required", { orgId: params.id });
      return NextResponse.json({ error: "Role ID is required" }, { status: 400 });
    }
    await deleteRole(roleId, params.id);
    return NextResponse.json({ success: true });
  } catch (error) {
    log("error", "Error in DELETE handler", { orgId: params.id, error: (error as Error).message });
    return NextResponse.json({ error: (error as Error).message }, { status: 500 });
  }
}

// Keep existing utility functions for potential reuse
async function getRolesByOrganization(organizationId: string) {
  log("info", "Fetching roles for organization", { organizationId });
  const organization = await prisma.organization.findUnique({
    where: { id: organizationId },
  });
  if (!organization) {
    log("error", "Organization not found", { organizationId });
    throw new Error(`Organization with id ${organizationId} not found`);
  }

  const roles = await prisma.role.findMany({
    where: { organizationId },
    include: {
      unitAssignments: true,
      userAssignments: true,
      rolePermissions: { include: { permission: true } },
    },
    orderBy: [{ level: "asc" }, { sortOrder: "asc" }, { name: "asc" }],
  });
  log("info", "Fetched roles successfully", { organizationId, rolesCount: roles.length });
  return roles;
}

async function deleteRole(roleId: string, organizationId: string) {
  log("info", "Deleting role", { roleId, organizationId });
  const role = await prisma.role.findUnique({
    where: { id: roleId },
    include: { children: true },
  });
  if (!role || role.organizationId !== organizationId) {
    log("error", "Role not found or does not belong to organization", { roleId, organizationId });
    throw new Error("Role not found or does not belong to the specified organization");
  }

  if (role.children.length > 0) {
    log("error", "Cannot delete role with child roles", { roleId, organizationId });
    throw new Error("Cannot delete role with child roles");
  }

  await prisma.role.delete({
    where: { id: roleId },
  });
  log("info", "Role deleted successfully", { roleId, organizationId });
}