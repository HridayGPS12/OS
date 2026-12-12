import { NextResponse } from "next/server";
import { currentUser } from "@/lib/auth";
import { db } from "@/lib/db";

export async function GET() {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Sign in to continue." }, { status: 401 });
  const database = db();
  const data = {
    profile: user,
    tasks: database.prepare("SELECT title,subject,due_date as dueDate,priority,completed,created_at as createdAt FROM tasks WHERE user_id=?").all(user.id),
    library: database.prepare("SELECT title,kind,content,created_at as createdAt FROM library_items WHERE user_id=?").all(user.id),
    aiUsage: database.prepare("SELECT feature,input_tokens as inputTokens,output_tokens as outputTokens,created_at as createdAt FROM ai_usage WHERE user_id=?").all(user.id),
  };
  return new NextResponse(JSON.stringify(data, null, 2), { headers: { "content-type": "application/json", "content-disposition": "attachment; filename=student-os-export.json" } });
}

export async function DELETE() {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Sign in to continue." }, { status: 401 });
  db().prepare("DELETE FROM users WHERE id=?").run(user.id);
  return NextResponse.json({ ok: true });
}
