import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db/prisma";
import { authErrorResponse, requireSuperAdmin } from "@/lib/auth/session";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { normalizeAppRole } from "@/lib/auth/roles";

const UpdateAccountSchema = z.object({
  action: z
    .enum(["UPDATE", "ACTIVATE", "DEACTIVATE", "RESET_PASSWORD"])
    .default("UPDATE"),
  role: z.enum(["officer", "admin", "super_admin", "citizen"]).optional(),
  isActive: z.boolean().optional(),
  departmentId: z.string().trim().nullable().optional(),
  jurisdiction: z.string().trim().max(120).nullable().optional(),
  escalationRank: z.number().int().min(1).max(3).optional(),
  fullName: z.string().trim().min(2).max(120).optional(),
});

async function countActiveSuperAdmins(adminClient: ReturnType<typeof createSupabaseAdminClient>) {
  const [{ data }, profiles] = await Promise.all([
    adminClient.auth.admin.listUsers({ page: 1, perPage: 200 }),
    prisma.profile.findMany({ select: { id: true, isActive: true } }),
  ]);
  const activeMap = new Map(profiles.map((p) => [p.id, p.isActive !== false]));
  return (data?.users ?? []).filter((u) => {
    const role = normalizeAppRole(u.app_metadata?.role);
    const active = activeMap.get(u.id) ?? !u.banned_until;
    return role === "super_admin" && active;
  }).length;
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireSuperAdmin();
    const { id } = await params;
    const raw = await request.json().catch(() => null);
    const parsed = UpdateAccountSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        {
          success: false,
          error: parsed.error.errors.map((e) => e.message).join("; "),
        },
        { status: 400 }
      );
    }

    const input = parsed.data;
    const adminClient = createSupabaseAdminClient();
    const { data: targetRes, error: fetchErr } =
      await adminClient.auth.admin.getUserById(id);

    if (fetchErr || !targetRes.user) {
      return NextResponse.json(
        { success: false, error: "Target user not found" },
        { status: 404 }
      );
    }

    const target = targetRes.user;
    const currentRole = normalizeAppRole(target.app_metadata?.role);

    // Prevent self-role modification
    if (actor.id === id && input.role && input.role !== currentRole) {
      await prisma.securityEvent.create({
        data: {
          actorUserId: actor.id,
          actorRole: actor.role,
          eventType: "ROLE_CHANGE_BLOCKED",
          severity: "HIGH",
          blockedAction: "SELF_ROLE_CHANGE",
          sanitizedNote: "Blocked attempt to modify own role",
          metadataJson: { targetUserId: id, attemptedRole: input.role },
        },
      });
      return NextResponse.json(
        { success: false, error: "You cannot modify your own role." },
        { status: 403 }
      );
    }

    // Handle secure password recovery link trigger (never logs/returns plaintext password or token)
    if (input.action === "RESET_PASSWORD") {
      if (!target.email) {
        return NextResponse.json(
          { success: false, error: "User has no email address for reset." },
          { status: 400 }
        );
      }
      const { error: resetErr } = await adminClient.auth.admin.generateLink({
        type: "recovery",
        email: target.email,
      });
      if (resetErr) {
        return NextResponse.json(
          { success: false, error: resetErr.message || "Failed to initiate password reset." },
          { status: 400 }
        );
      }
      await prisma.securityEvent.create({
        data: {
          actorUserId: actor.id,
          actorRole: actor.role,
          eventType: "ADMIN_ACCOUNT_CHANGE",
          severity: "MEDIUM",
          sanitizedNote: `Initiated secure credential reset for ${target.email}`,
          metadataJson: { targetUserId: id, action: "RESET_PASSWORD" },
        },
      });
      return NextResponse.json({
        success: true,
        data: {
          id,
          resetInitiated: true,
          message: "Password reset initiated via Supabase Auth recovery flow.",
        },
      });
    }

    const nextActive =
      input.action === "DEACTIVATE"
        ? false
        : input.action === "ACTIVATE"
          ? true
          : input.isActive;
    const nextRole = input.role ?? currentRole;

    // Prevent disabling or demoting the final active super_admin
    const losingSuperAdmin =
      currentRole === "super_admin" &&
      (nextRole !== "super_admin" || nextActive === false);
    if (losingSuperAdmin) {
      const superAdminCount = await countActiveSuperAdmins(adminClient);
      if (superAdminCount <= 1) {
        await prisma.securityEvent.create({
          data: {
            actorUserId: actor.id,
            actorRole: actor.role,
            eventType: "ROLE_CHANGE_BLOCKED",
            severity: "CRITICAL",
            blockedAction: "REMOVE_LAST_SUPER_ADMIN",
            sanitizedNote: "Blocked attempt to deactivate or demote the last active Super Admin",
            metadataJson: { targetUserId: id },
          },
        });
        return NextResponse.json(
          {
            success: false,
            error: "Cannot deactivate or demote the final active Super Admin account.",
          },
          { status: 409 }
        );
      }
    }

    if (input.departmentId) {
      const dept = await prisma.department.findUnique({
        where: { department_id: input.departmentId },
      });
      if (!dept) {
        return NextResponse.json(
          { success: false, error: `Unknown department: ${input.departmentId}` },
          { status: 400 }
        );
      }
    }

    const updateAuthPayload: Parameters<typeof adminClient.auth.admin.updateUserById>[1] = {};
    if (nextRole !== currentRole) {
      updateAuthPayload.app_metadata = {
        ...(target.app_metadata ?? {}),
        role: nextRole,
      };
    }
    if (nextActive === false) {
      updateAuthPayload.ban_duration = "87600h"; // ~10 years
    } else if (nextActive === true) {
      updateAuthPayload.ban_duration = "none";
    }

    if (Object.keys(updateAuthPayload).length > 0) {
      const { error: updateErr } = await adminClient.auth.admin.updateUserById(
        id,
        updateAuthPayload
      );
      if (updateErr) {
        return NextResponse.json(
          { success: false, error: updateErr.message },
          { status: 500 }
        );
      }
    }

    const profileData: Record<string, unknown> = {
      role: nextRole,
    };
    if (nextActive !== undefined) profileData.isActive = nextActive;
    if (input.departmentId !== undefined) profileData.departmentId = input.departmentId;
    if (input.jurisdiction !== undefined) profileData.jurisdiction = input.jurisdiction;
    if (input.escalationRank !== undefined) profileData.escalationRank = input.escalationRank;
    if (input.fullName !== undefined) profileData.fullName = input.fullName;

    await prisma.profile.upsert({
      where: { id },
      create: {
        id,
        email: target.email ?? null,
        fullName: input.fullName ?? null,
        role: nextRole,
        isActive: nextActive !== false,
        departmentId: input.departmentId ?? null,
        jurisdiction: input.jurisdiction ?? null,
        escalationRank: input.escalationRank ?? 1,
      },
      update: profileData,
    });

    await prisma.securityEvent.create({
      data: {
        actorUserId: actor.id,
        actorRole: actor.role,
        eventType: "ADMIN_ACCOUNT_CHANGE",
        severity: nextActive === false || nextRole !== currentRole ? "HIGH" : "MEDIUM",
        sanitizedNote: `Updated account ${target.email ?? id}: action=${input.action}, role=${currentRole}->${nextRole}, active=${nextActive ?? "unchanged"}`,
        metadataJson: {
          targetUserId: id,
          previousRole: currentRole,
          newRole: nextRole,
          isActive: nextActive,
          departmentId: input.departmentId,
        },
      },
    });

    return NextResponse.json({
      success: true,
      data: {
        id,
        role: nextRole,
        isActive: nextActive,
        departmentId: input.departmentId,
        jurisdiction: input.jurisdiction,
        escalationRank: input.escalationRank,
      },
    });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    console.error("[Admin Accounts PATCH] Error:", error);
    return NextResponse.json(
      { success: false, error: "Failed to update account" },
      { status: 500 }
    );
  }
}
