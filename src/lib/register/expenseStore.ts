/** What the office costs (months.ts), one row per amount. Only an owner reads or writes them; nothing is deleted, only taken out. */
import { queryNeon } from "../neonDb";
import { line, record, RegisterRefusal, RegisterStoreError } from "./base";
import { dayFrom, MAX_AMOUNT } from "./money";
import { EXPENSE_GROUPS, monthFrom, type Expense, type ExpenseGroup } from "./months";
import { ensureRegisterSchema, inTransaction } from "./store";

const groupFrom = (value: unknown): ExpenseGroup | undefined => EXPENSE_GROUPS.find((group) => group === value);
const mine = (owner: boolean) => { if (!owner) throw new RegisterRefusal("Оффисын зардлыг зөвхөн эрхтэй хүн бичнэ.", 403); };

export async function readExpenses(owner: boolean): Promise<Expense[]> {
  if (!owner) return [];
  await ensureRegisterSchema();
  const result = await queryNeon<{ id: string; amount: string; name: string; grp: string; day: string | null; month: string | null; created_by: string }>(
    "SELECT id, amount, name, grp, to_char(day, 'YYYY-MM-DD') AS day, month, created_by FROM travel_register_expenses WHERE removed_at IS NULL ORDER BY created_at, id");
  if (!result) throw new RegisterStoreError("no_database");
  return result.rows.map((row) => ({ id: row.id, amount: Number(row.amount), name: row.name, group: groupFrom(row.grp) ?? "Бусад", day: row.day, month: monthFrom(row.month), createdBy: row.created_by }));
}

/** A new expense, or a change to one: the browser makes `id`, so a resend is the same expense. */
export async function saveExpense(id: string, value: unknown, who: string, owner: boolean): Promise<void> {
  mine(owner);
  const source = record(value);
  const [amount, name, group] = [Number(source.amount), line(source.name, 200), groupFrom(source.group)];
  if (!Number.isSafeInteger(amount) || amount === 0 || Math.abs(amount) > MAX_AMOUNT) throw new RegisterRefusal("Дүн буруу байна.");
  if (!name) throw new RegisterRefusal("Юунд зарцуулснаа бичнэ үү.");
  if (!group) throw new RegisterRefusal("Бүлгээ сонгоно уу.");
  const day = dayFrom(source.day);
  if (source.day && !day) throw new RegisterRefusal("Өдөр буруу байна.");
  const month = monthFrom(source.month) ?? day?.slice(0, 7) ?? null;
  if (!month) throw new RegisterRefusal("Аль сарын зардал болохыг сонгоно уу.");
  await inTransaction(async (client) => {
    const saved = await client.query(
      `INSERT INTO travel_register_expenses (id, amount, name, grp, day, month, created_by, updated_by) VALUES ($1, $2, $3, $4, $5::date, $6, $7, $7)
       ON CONFLICT (id) DO UPDATE SET amount = EXCLUDED.amount, name = EXCLUDED.name, grp = EXCLUDED.grp, day = EXCLUDED.day, month = EXCLUDED.month, updated_by = EXCLUDED.updated_by, updated_at = NOW()
       WHERE travel_register_expenses.removed_at IS NULL RETURNING id`, [id, amount, name, group, day, month, who]);
    if (!saved.rows.length) throw new RegisterRefusal("Энэ зардлыг хассан байна. Хуудсыг шинэчилнэ үү.", 409);
  });
}

export async function setExpenseRemoved(id: string, removed: boolean, who: string, owner: boolean): Promise<void> {
  mine(owner);
  await inTransaction(async (client) => {
    const done = await client.query(`UPDATE travel_register_expenses SET removed_at = ${removed ? "NOW()" : "NULL"}, removed_by = $2 WHERE id = $1 RETURNING id`, [id, removed ? who : null]);
    if (!done.rows.length) throw new RegisterRefusal("Энэ зардал олдсонгүй. Хуудсыг шинэчилнэ үү.", 404);
  });
}
