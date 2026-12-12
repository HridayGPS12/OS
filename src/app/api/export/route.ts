import { NextResponse } from "next/server";
import { currentUser } from "@/lib/auth";
import { db } from "@/lib/db";

export async function GET() {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Sign in to continue." }, { status: 401 });
  const database = db(user.id);
  const [tasks, library, aiUsage] = await Promise.all([
    database.query("SELECT title,subject,due_date as dueDate,priority,completed,created_at as createdAt FROM tasks WHERE user_id=?", [user.id]),
    database.query("SELECT title,kind,content,created_at as createdAt FROM library_items WHERE user_id=?", [user.id]),
    database.query("SELECT feature,input_tokens as inputTokens,output_tokens as outputTokens,created_at as createdAt FROM ai_usage WHERE user_id=?", [user.id]),
  ]);
  const data = {
    profile: user,
    tasks: tasks.rows,
    library: library.rows,
    aiUsage: aiUsage.rows,
  };
  return new NextResponse(JSON.stringify(data, null, 2), { headers: { "content-type": "application/json", "content-disposition": "attachment; filename=student-os-export.json" } });
}

export async function DELETE() {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Sign in to continue." }, { status: 401 });
  await db().query("DELETE FROM users WHERE id=?", [user.id]);
  return NextResponse.json({ ok: true });
}
