/** How long an important download may take (a slow phone connection, a sleeping server). */
const PATIENCE = 30000

/** The row a query gives back (null = there is none). Throws when the server answers with an error or does not answer in time. */
export async function answer<T>(query: PromiseLike<{ data: T; error: unknown }>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const res = await Promise.race([Promise.resolve(query), new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('No answer from the server.')), PATIENCE) })])
    if (res.error) throw res.error
    return res.data
  } finally { clearTimeout(timer) }
}
