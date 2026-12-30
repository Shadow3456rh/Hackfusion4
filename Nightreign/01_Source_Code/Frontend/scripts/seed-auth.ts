import "dotenv/config";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { PrismaClient } from "@prisma/client";

interface SeedUserSpec {
  role: "citizen" | "officer" | "admin" | "super_admin";
  email: string;
  password: string;
  fullName: string;
}

function requireEnv(name: string): string {
  const val = process.env[name]?.trim();
  if (!val) {
    throw new Error(
      `Missing required environment variable: ${name}. Set it in .env before running npm run auth:seed.`
    );
  }
  return val;
}

async function findUserByEmail(
  adminClient: SupabaseClient,
  email: string
) {
  let page = 1;
  const perPage = 200;
  const target = email.toLowerCase();

  while (true) {
    const { data, error } = await adminClient.auth.admin.listUsers({
      page,
      perPage,
    });
    if (error) {
      throw new Error(`Failed to list Supabase users: ${error.message}`);
    }
    const match = data.users.find(
      (u) => u.email?.toLowerCase() === target
    );
    if (match) return match;
    if (data.users.length < perPage) return null;
    page += 1;
  }
}

async function main() {
  const supabaseUrl = requireEnv("NEXT_PUBLIC_SUPABASE_URL");
  const serviceRoleKey = requireEnv("SUPABASE_SERVICE_ROLE_KEY");

  const citizenEmail = requireEnv("DEMO_CITIZEN_EMAIL");
  const citizenPassword = requireEnv("DEMO_CITIZEN_PASSWORD");
  const adminEmail = requireEnv("DEMO_ADMIN_EMAIL");
  const adminPassword = requireEnv("DEMO_ADMIN_PASSWORD");

  const specs: SeedUserSpec[] = [
    {
      role: "citizen",
      email: citizenEmail,
      password: citizenPassword,
      fullName: "Demo Citizen",
    },
    {
      role: "super_admin",
      email: adminEmail,
      password: adminPassword,
      fullName: "Demo Super Admin",
    },
  ];

  const opsAdminEmail = process.env.DEMO_OPS_ADMIN_EMAIL?.trim();
  const opsAdminPassword = process.env.DEMO_OPS_ADMIN_PASSWORD?.trim();
  if (opsAdminEmail && opsAdminPassword) {
    specs.push({
      role: "admin",
      email: opsAdminEmail,
      password: opsAdminPassword,
      fullName: "Demo Operational Admin",
    });
  }

  const officerEmail = process.env.DEMO_OFFICER_EMAIL?.trim();
  const officerPassword = process.env.DEMO_OFFICER_PASSWORD?.trim();
  if (officerEmail && officerPassword) {
    specs.push({
      role: "officer",
      email: officerEmail,
      password: officerPassword,
      fullName: "Demo Department Officer",
    });
  }

  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });

  const prisma = new PrismaClient({
    datasources: {
      db: {
        url: process.env.DIRECT_URL || process.env.DATABASE_URL,
      },
    },
  });

  try {
    for (const spec of specs) {
      const existing = await findUserByEmail(adminClient, spec.email);
      let userId: string;

      if (existing) {
        const { data: updated, error: updateErr } =
          await adminClient.auth.admin.updateUserById(existing.id, {
            password: spec.password,
            email_confirm: true,
            user_metadata: {
              ...(existing.user_metadata ?? {}),
              full_name: spec.fullName,
            },
            app_metadata: {
              ...(existing.app_metadata ?? {}),
              role: spec.role,
            },
          });
        if (updateErr || !updated.user) {
          throw new Error(
            `Failed updating ${spec.role} (${spec.email}): ${updateErr?.message}`
          );
        }
        userId = updated.user.id;
        console.log(
          `[auth:seed] Updated ${spec.role}: ${spec.email} (id=${userId})`
        );
      } else {
        const { data: created, error: createErr } =
          await adminClient.auth.admin.createUser({
            email: spec.email,
            password: spec.password,
            email_confirm: true,
            user_metadata: {
              full_name: spec.fullName,
            },
            app_metadata: {
              role: spec.role,
            },
          });
        if (createErr || !created.user) {
          throw new Error(
            `Failed creating ${spec.role} (${spec.email}): ${createErr?.message}`
          );
        }
        userId = created.user.id;
        console.log(
          `[auth:seed] Created ${spec.role}: ${spec.email} (id=${userId})`
        );
      }

      await prisma.profile.upsert({
        where: { id: userId },
        create: {
          id: userId,
          fullName: spec.fullName,
          email: spec.email,
          role: spec.role,
          isActive: true,
          escalationRank: spec.role === "super_admin" ? 3 : spec.role === "admin" ? 2 : 1,
          phoneVerified: false,
          phonePromptSkipped: true,
        },
        update: {
          fullName: spec.fullName,
          email: spec.email,
          role: spec.role,
          isActive: true,
          phonePromptSkipped: true,
        },
      });

      if (spec.role === "citizen") {
        const attached = await prisma.report.updateMany({
          where: { userId: null },
          data: { userId },
        });
        if (attached.count > 0) {
          console.log(
            `[auth:seed] Attached ${attached.count} legacy demo report(s) to demo citizen.`
          );
        }
      }
    }

    console.log("[auth:seed] Demo citizen & admin accounts synced.");
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error("[auth:seed] Error:", err instanceof Error ? err.message : err);
  process.exit(1);
});
