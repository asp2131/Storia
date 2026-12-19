import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { assertBookAccess, requireStudio } from "@/lib/admin-auth";
import { putMedia } from "@/lib/media/store";

const supabaseUrl =
  process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || "";
const serviceRoleKey =
  process.env.SUPABASE_SERVICE_ROLE_KEY || "";

function buildClient() {
  if (!supabaseUrl || !serviceRoleKey) return null;
  return createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false },
  });
}

const ALLOWED_AUDIO_TYPES = [
  "audio/mpeg",
  "audio/mp3",
  "audio/wav",
  "audio/wave",
  "audio/x-wav",
  "audio/ogg",
  "audio/flac",
  "audio/aac",
  "audio/mp4",
  "audio/x-m4a",
  "audio/webm",
];

const MAX_SIZE = 50 * 1024 * 1024; // 50 MB

export async function POST(request: NextRequest) {
  const authResult = await requireStudio();
  if (authResult instanceof NextResponse) return authResult;

  const supabase = buildClient();
  if (!supabase) {
    return NextResponse.json(
      { error: "Missing Supabase configuration." },
      { status: 500 }
    );
  }

  try {
    const formData = await request.formData();
    const file = formData.get("file") as File | null;
    const bookId = formData.get("bookId") as string | null;

    const denied = await assertBookAccess(authResult.user, bookId);
    if (denied) return denied;

    if (!file) {
      return NextResponse.json({ error: "No file provided." }, { status: 400 });
    }

    if (!ALLOWED_AUDIO_TYPES.includes(file.type) && !file.name.match(/\.(mp3|wav|ogg|flac|aac|m4a|webm)$/i)) {
      return NextResponse.json(
        { error: "Invalid file type. Supported: MP3, WAV, OGG, FLAC, AAC, M4A, WebM." },
        { status: 400 }
      );
    }

    if (file.size > MAX_SIZE) {
      return NextResponse.json(
        { error: "File too large. Maximum size is 50MB." },
        { status: 400 }
      );
    }

    const ext = file.name.split(".").pop()?.toLowerCase() || "mp3";
    const timestamp = Date.now();
    const random = Math.random().toString(36).substring(2, 8);
    const safeName = file.name
      .replace(/\.[^.]+$/, "")
      .replace(/[^a-zA-Z0-9_-]/g, "_")
      .substring(0, 60);

    const filePath = bookId
      ? `books/${bookId}/audio/${safeName}_${timestamp}_${random}.${ext}`
      : `audio/uploads/${safeName}_${timestamp}_${random}.${ext}`;

    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    let url: string;
    try {
      url = await putMedia(filePath, buffer, file.type || "audio/mpeg");
    } catch (uploadError) {
      console.error("[audio-uploads] Failed to upload:", uploadError);
      return NextResponse.json(
        { error: "Failed to upload file." },
        { status: 500 }
      );
    }

    return NextResponse.json({
      url,
      path: filePath,
      name: file.name,
      size: file.size,
    });
  } catch (error) {
    console.error("[audio-uploads] Error:", error);
    return NextResponse.json(
      { error: "Failed to process audio upload." },
      { status: 500 }
    );
  }
}
