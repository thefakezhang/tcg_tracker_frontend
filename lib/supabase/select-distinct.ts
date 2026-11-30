// Distinct values of one column, correct whatever the PostgREST row cap.
//
// PostgREST has no DISTINCT, and the obvious substitute - read the column and
// de-duplicate in the browser - is the capped read lib/supabase/select-all.ts
// exists to prevent: the response stops at max_rows (1000) with no error, so
// every value whose rows sort past the cutoff silently disappears. The Pokemon
// match-memory source chips did exactly that, reading 1000 of 36,204 rows.
//
// selectDistinct walks the values instead, one request per value: the smallest
// value, then the smallest value greater than the last one, until none is left.
// Each request returns one row, so the cap never applies, and with an index on
// the column each step is an index probe (about a millisecond on cloud for the
// match-memory tables). It suits a column with a few dozen values, such as a
// source name; a column with thousands belongs in an RPC instead.

// Structural shape of the builder methods the walk needs, typed here for the
// same reason as select-all.ts: the SDK's builder generics would couple this
// helper to the SDK version.
interface DistinctBuilder {
  not(column: string, operator: string, value: null): DistinctBuilder;
  gt(column: string, value: string): DistinctBuilder;
  order(column: string, opts: { ascending: boolean }): DistinctBuilder;
  limit(n: number): PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>;
}

// A hard stop, so a column with far more values than this helper is meant for
// fails loudly instead of firing thousands of requests.
const MAX_VALUES = 200;

/**
 * Every distinct non-null value of `column`, in the database's sort order.
 *
 * `build` must return a FRESH builder each call (`supabase.from(t).select(column)`,
 * plus any filter), because a PostgREST builder is a one-shot thenable.
 */
export async function selectDistinct(build: () => unknown, column: string): Promise<string[]> {
  const out: string[] = [];
  for (;;) {
    let q = (build() as DistinctBuilder).not(column, "is", null);
    if (out.length > 0) q = q.gt(column, out[out.length - 1]);
    const { data, error } = await q.order(column, { ascending: true }).limit(1);
    if (error) throw error;
    const value = ((data ?? [])[0] as Record<string, unknown> | undefined)?.[column];
    if (typeof value !== "string") return out;
    out.push(value);
    if (out.length >= MAX_VALUES) {
      throw new Error(`selectDistinct: ${column} has more than ${MAX_VALUES} values; read it through an RPC`);
    }
  }
}
