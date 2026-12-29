import type { User } from "@supabase/supabase-js";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { normalizeAppRole, type AppRole } from "./roles";

export const AUTH_CHANGE_EVENT = "civitas-auth-change";
export const MANUAL_SIGNOUT_KEY = "civitas_manual_signout";

export interface ClientAuthUser {
  id: string;
  email: string;
  name: string;
  initial: string;
  avatarUrl: string | null;
  role: AppRole;
  phoneVerified: boolean;
}

export interface CitizenPreferences {
  name: string;
  email: string;
  phone: string;
  preferredLanguage: string;
  autoDetectLocation: boolean;
  autoReadBack: boolean;
}

export function getDefaultCitizenPreferences(): CitizenPreferences {
  return {
    name: "",
    email: "",
    phone: "",
    preferredLanguage: "Auto-Detect",
    autoDetectLocation: true,
    autoReadBack: true,
  };
}

export function mapSupabaseUserToClient(user: User): ClientAuthUser {
  const meta = user.user_metadata ?? {};
  const rawName =
    (typeof meta.full_name === "string" && meta.full_name.trim()) ||
    (typeof meta.name === "string" && meta.name.trim()) ||
    user.email?.split("@")[0] ||
    "Citizen";

  const avatarUrl =
    (typeof meta.avatar_url === "string" && meta.avatar_url.trim()) ||
    (typeof meta.picture === "string" && meta.picture.trim()) ||
    null;

  const role: AppRole = normalizeAppRole(user.app_metadata?.role);

  return {
    id: user.id,
    email: user.email || "",
    name: rawName,
    initial: rawName.charAt(0).toUpperCase() || "C",
    avatarUrl,
    role,
    phoneVerified: Boolean(user.phone_confirmed_at),
  };
}

export async function getClientAuthUser(): Promise<ClientAuthUser | null> {
  if (
    !process.env.NEXT_PUBLIC_SUPABASE_URL ||
    !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  ) {
    return null;
  }

  try {
    const supabase = createSupabaseBrowserClient();
    const {
      data: { user },
      error,
    } = await supabase.auth.getUser();
    if (error || !user) return null;
    return mapSupabaseUserToClient(user);
  } catch {
    return null;
  }
}

export async function signOutSupabase(): Promise<void> {
  if (typeof window !== "undefined") {
    window.localStorage.setItem(MANUAL_SIGNOUT_KEY, String(Date.now()));
  }

  try {
    if (
      process.env.NEXT_PUBLIC_SUPABASE_URL &&
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
    ) {
      const supabase = createSupabaseBrowserClient();
      await supabase.auth.signOut();
    }
  } catch {
    // Proceed with local cleanup even if remote sign-out fails
  }

  if (typeof window !== "undefined") {
    window.localStorage.removeItem("civitas_auth_user");
    window.localStorage.removeItem("civitas_citizen_prefs");
    window.localStorage.removeItem("civitas_my_reports");
    window.dispatchEvent(new Event(AUTH_CHANGE_EVENT));
  }
}
