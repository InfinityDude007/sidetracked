const REQUEST_TIMEOUT_MS = 15 * 1000;

/** fetch, but it always gives up after 15 seconds. */
export async function fetchWithTimeout(
    url: string,
    options: RequestInit = {},
): Promise<Response> {
    // VS Code's fetch can get stuck before it looks at the signal, so race it too.
    const signal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
    const timeout = new Promise<never>((_resolve, reject) => {
        signal.addEventListener("abort", () =>
            reject(new Error("Spotify took too long to answer. Try again.")),
        );
    });
    return Promise.race([fetch(url, { ...options, signal }), timeout]);
}
