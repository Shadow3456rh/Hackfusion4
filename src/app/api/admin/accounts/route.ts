import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db/prisma";
import { authErrorResponse, requireSuperAdmin } from "@/lib/auth/session";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { normalizeAppRole } from "@/lib/auth/roles";

const CreateAccountSchema = z.object({
  email: z.string().trim().email("Valid email required"),
  fullName: z.string().trim().min(2, "Full name required").max(120),
  role: z.enum(["officer", "admin"]),
  departmentId: z.string().trim().nullable().optional(),
  jurisdiction: z.string().trim().max(120).nullable().optional(),
  escalationRank: z.number().int().min(1).max(3).optional().default(1),
});

export async function GET() {
  try {
    await requireSuperAdmin();
    const adminClient = createSupabaseAdminClient();

    const [profiles, departments, authListRes] = await Promise.all([
      prisma.profile.findMany({
        orderBy: { createdAt: "desc" },
      }),
      prisma.department.findMany({
        select: { department_id: true, department_name: true },
        orderBy: { department_id: "asc" },
      }),
      adminClient.auth.admin.listUsers({ page: 1, perPage: 200 }),
    ]);

    const deptMap = new Map(departments.map((d) => [d.department_id, d.department_name]));
    const profileMap = new Map(profiles.map((p) => [p.id, p]));
    const authUsers = authListRes.data?.users ?? [];

    const workloadCounts = await prisma.report.groupBy({
      by: ["assignedOfficerId"],
      where: {
        assignedOfficerId: { not: null },
        status: { notIn: ["RESOLVED", "CLOSED"] },
      },
      _count: { _all: true },
    });
    const workloadMap = new Map(
      workloadCounts
        .filter((w) => w.assignedOfficerId)
        .map((w) => [w.assignedOfficerId!, w._count._all])
    );

    const accounts = authUsers
      .map((u) => {
        const role = normalizeAppRole(u.app_metadata?.role);
        if (role === "citizen") return null;
        const p = profileMap.get(u.id);
        const deptId = p?.departmentId ?? null;
        return {
          id: u.id,
          email: u.email ?? p?.email ?? "",
          fullName:
            p?.fullName ??
            (typeof u.user_metadata?.full_name === "string"
              ? u.user_metadata.full_name
              : "Staff Member"),
          role,
          isActive: p ? p.isActive !== false : !u.banned_until,
          departmentId: deptId,
          departmentName: deptId ? deptMap.get(deptId) ?? deptId : null,
          jurisdiction: p?.jurisdiction ?? null,
          escalationRank: p?.escalationRank ?? (role === "super_admin" ? 3 : 1),
          activeWorkload: workloadMap.get(u.id) ?? 0,
          createdAt: p?.createdAt?.toISOString() ?? u.created_at,
          lastLoginAt: p?.lastLoginAt?.toISOString() ?? u.last_sign_in_at ?? null,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
      .sort((a, b) => a.role.localeCompare(b.role) || a.email.localeCompare(b.email));

    const activity = await prisma.securityEvent.findMany({
      where: {
        eventType: {
          in: ["ADMIN_ACCOUNT_CHANGE", "ROLE_CHANGE_BLOCKED"],
        },
      },
      orderBy: { createdAt: "desc" },
      take: 40,
    });

    return NextResponse.json({
      success: true,
      data: {
        accounts,
        departments,
        activity,
      },
    });
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    console.error("[Admin Accounts GET] Error:", error);
    return NextResponse.json(
      { success: false, error: "Failed to load administrator accounts" },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await requireSuperAdmin();
    const raw = await request.json().catch(() => null);
    const parsed = CreateAccountSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        {
          success: false,
          error: parsed.error.errors.map((e) => e.message).join("; "),
        },
        { status: 400 }
      );
    }

    const { email, fullName, role, departmentId, jurisdiction, escalationRank } =
      parsed.data;

    if (departmentId) {
      const dept = await prisma.department.findUnique({
        where: { department_id: departmentId },
      });
      if (!dept) {
        return NextResponse.json(
          { success: false, error: `Unknown department: ${departmentId}` },
          { status: 400 }
        );
      }
    }

    const adminClient = createSupabaseAdminClient();
    // Use Supabase invitation flow — never generate, store, or return plaintext passwords.
    const { data: inviteData, error: inviteError } =
      await adminClient.auth.admin.inviteUserByEmail(email, {
        data: { full_name: fullName },
      });

    if (inviteError || !inviteData.user) {
      // Fallback: if SMTP invite fails in offline local dev, still reject safely without creating plaintext password
      console.warn("[Admin Accounts POST] Invite failed:", inviteError?.message);
      return NextResponse.json(
        {
          success: false,
          error:
            inviteError?.message ||
            "Could not invite user via Supabase Auth (check SMTP settings or whether email already exists).",
        },
        { status: 400 }
      );
    }

    const userId = inviteData.user.id;
    const { error: metaErr } = await adminClient.auth.admin.updateUserById(
      userId,
      {
        app_metadata: {
          ...(inviteData.user.app_metadata ?? {}),
          role,
        },
      }
    );
    if (metaErr) {
      console.warn("[Admin Accounts POST] Failed setting app_metadata.role:", metaErr.message);
      return NextResponse.json(
        { success: false, error: "Account created but failed to assign role metadata" },
        { status: 500 }
      );
    }

    await prisma.profile.upsert({
      where: { id: userId },
      create: {
        id: userId,
        fullName,
        email,
        role,
        isActive: true,
        departmentId: departmentId ?? null,
        jurisdiction: jurisdiction ?? null,
        escalationRank,
      },
      update: {
        fullName,
        email,
        role,
        isActive: true,
        departmentId: departmentId ?? null,
        jurisdiction: jurisdiction ?? null,
        escalationRank,
      },
    });

    await prisma.securityEvent.create({
      data: {
        actorUserId: actor.id,
        actorRole: actor.role,
        eventType: "ADMIN_ACCOUNT_CHANGE",
        severity: "MEDIUM",
        sanitizedNote: `Super Admin invited new ${role} account (${email})`,
        metadataJson: {
          targetUserId: userId,
          targetRole: role,
          departmentId: departmentId ?? null,
        },
      },
    });

    return NextResponse.json(
      {
        success: true,
        data: {
          id: userId,
          email,
          fullName,
          role,
          isActive: true,
          departmentId: departmentId ?? null,
          jurisdiction: jurisdiction ?? null,
          escalationRank,
        },
      },
      { status: 201 }
    );
  } catch (error) {
    const authRes = authErrorResponse(error);
    if (authRes) return authRes;
    console.error("[Admin Accounts POST] Error:", error);
    return NextResponse.json(
      { success: false, error: "Failed to create account" },
      { status: 500 }
    );
  }
}
