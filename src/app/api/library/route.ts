import { NextRequest, NextResponse } from "next/server";
import { currentUser, newId } from "@/lib/auth";
import { db } from "@/lib/db";

export async function GET() {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Sign in to continue." }, { status: 401 });
  const items = await db(user.id).query("SELECT id,title,kind,content,created_at as createdAt FROM library_items WHERE user_id=? ORDER BY created_at DESC", [user.id]);
  return NextResponse.json({ items: items.rows });
}

export async function POST(request: NextRequest) {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Sign in to continue." }, { status: 401 });
  const { title, kind, content } = await request.json();
  const safeTitle = String(title || "Saved study material").slice(0, 180);
  const safeKind = String(kind || "notes").slice(0, 40);
  const safeContent = String(content || "").slice(0, 50000);
  if (!safeContent) return NextResponse.json({ error: "There’s no study material to save yet." }, { status: 400 });
  const id = newId();
  await db(user.id).query("INSERT INTO library_items(id,user_id,title,kind,content) VALUES(?,?,?,?,?)", [id, user.id, safeTitle, safeKind, safeContent]);
  return NextResponse.json({ id }, { status: 201 });
}

export async function DELETE(request: NextRequest) {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Sign in to continue." }, { status: 401 });
  const id = new URL(request.url).searchParams.get("id");
  const result = await db(user.id).query("DELETE FROM library_items WHERE id=? AND user_id=?", [id, user.id]);
  return NextResponse.json({ ok: Boolean(result.rowCount) });
}
