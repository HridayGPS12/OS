import { NextRequest, NextResponse } from "next/server";
import { currentUser, newId } from "@/lib/auth";
import { db } from "@/lib/db";

export async function GET() {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Sign in to continue." }, { status: 401 });
  const tasks = await db(user.id).query("SELECT id,title,subject,due_date as dueDate,priority,completed FROM tasks WHERE user_id=? ORDER BY completed,due_date IS NULL,due_date", [user.id]);
  return NextResponse.json({ tasks: tasks.rows });
}

export async function POST(request: NextRequest) {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Sign in to continue." }, { status: 401 });
  const body = await request.json();
  const title = String(body.title ?? "").trim().slice(0, 180);
  if (!title) return NextResponse.json({ error: "Add a task name." }, { status: 400 });
  const task = { id: newId(), title, subject: String(body.subject ?? "General").slice(0, 60), dueDate: body.dueDate || null,
    priority: ["Low", "Medium", "High"].includes(body.priority) ? body.priority : "Medium", completed: false };
  await db(user.id).query("INSERT INTO tasks(id,user_id,title,subject,due_date,priority) VALUES(?,?,?,?,?,?)",
    [task.id, user.id, task.title, task.subject, task.dueDate, task.priority]);
  return NextResponse.json({ task }, { status: 201 });
}

export async function PATCH(request: NextRequest) {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Sign in to continue." }, { status: 401 });
  const { id, completed } = await request.json();
  const result = await db(user.id).query("UPDATE tasks SET completed=? WHERE id=? AND user_id=?", [Boolean(completed), String(id), user.id]);
  if (!result.rowCount) return NextResponse.json({ error: "Task not found." }, { status: 404 });
  return NextResponse.json({ ok: true });
}

export async function DELETE(request: NextRequest) {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Sign in to continue." }, { status: 401 });
  const id = new URL(request.url).searchParams.get("id");
  const result = await db(user.id).query("DELETE FROM tasks WHERE id=? AND user_id=?", [id, user.id]);
  return NextResponse.json({ ok: Boolean(result.rowCount) });
}
