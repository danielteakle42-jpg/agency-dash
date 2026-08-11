import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

export const runtime = "nodejs";

function cleanEnv(value: string | undefined) {
  if (!value) return "";
  const trimmed = value.trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function projectHost(url: string) {
  try {
    return new URL(url).hostname;
  } catch {
    return "unknown Supabase project";
  }
}

export async function POST(request: Request) {
  try {
    const { code } = (await request.json()) as { code?: string };

    const expectedCode = cleanEnv(process.env.ADMIN_LOGIN_CODE);
    const configuredPassword = cleanEnv(process.env.ADMIN_SUPABASE_PASSWORD);
    const adminEmail = cleanEnv(process.env.ADMIN_SUPABASE_EMAIL) || "admin@login.platinumpulse.app";
    const supabaseUrl = cleanEnv(process.env.NEXT_PUBLIC_SUPABASE_URL);
    const supabaseAnonKey = cleanEnv(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
    const submittedCode = (code || "").trim();

    if (!expectedCode || !supabaseUrl || !supabaseAnonKey) {
      return NextResponse.json(
        {
          error:
            "Owner login is not configured on this deployment. Check ADMIN_LOGIN_CODE, NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY in Vercel.",
        },
        { status: 503 },
      );
    }

    if (!submittedCode || submittedCode !== expectedCode) {
      return NextResponse.json({ error: "That Owner access code is incorrect." }, { status: 401 });
    }

    const authClient = createClient(supabaseUrl, supabaseAnonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    // Prefer the private Vercel password. For backwards compatibility with the
    // original Creator Hub, also try the Owner access code as the Supabase
    // password if the two differ. This means existing ppn777 Supabase admin
    // accounts continue to work even if ADMIN_SUPABASE_PASSWORD is stale.
    const passwords = Array.from(
      new Set([configuredPassword, submittedCode].filter((value): value is string => Boolean(value))),
    );

    let lastError = "No password candidates were available.";

    for (const password of passwords) {
      const { data, error } = await authClient.auth.signInWithPassword({
        email: adminEmail,
        password,
      });

      if (!error && data.session && data.user) {
        return NextResponse.json({
          access_token: data.session.access_token,
          refresh_token: data.session.refresh_token,
        });
      }

      lastError = error?.message || "No session returned";
      // Ensure a failed attempt does not leave any partial auth state around.
      await authClient.auth.signOut().catch(() => undefined);
    }

    console.error(
      `Owner Supabase authentication failed for ${adminEmail} on ${projectHost(supabaseUrl)}: ${lastError}`,
    );

    return NextResponse.json(
      {
        error: `Supabase rejected the Owner account on ${projectHost(supabaseUrl)}: ${lastError}. Check the admin email/password and make sure Vercel points at the same Supabase project.`,
      },
      { status: 401 },
    );
  } catch (error) {
    console.error("Owner login route failed:", error);
    return NextResponse.json(
      { error: error instanceof Error ? `Owner login failed: ${error.message}` : "Owner login could not be completed." },
      { status: 500 },
    );
  }
}
