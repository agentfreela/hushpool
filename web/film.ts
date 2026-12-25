declare const FixedLengthStream: new (length: number) => TransformStream<Uint8Array, Uint8Array>;

export type Film = { size: number; part: number };
type Assets = { fetch(url: URL): Promise<Response> };

export function serveFilm(request: Request, assets: Assets, { size, part }: Film) {
  const range = request.headers.get("range")?.match(/^bytes=(\d*)-(\d*)$/);
  const [, first, last] = range ?? ["", "", ""];
  const start = first ? Number(first) : last ? Math.max(0, size - Number(last)) : 0;
  const end = first && last ? Math.min(Number(last), size - 1) : size - 1;
  if (start > end) return new Response(null, { status: 416, headers: { "content-range": `bytes */${size}` } });

  let at = start;
  const body = new ReadableStream<Uint8Array>({
    async pull(stream) {
      const index = Math.floor(at / part);
      const answer = await assets.fetch(new URL(`/film/${index}.bin`, request.url));
      if (!answer.ok) throw new Error(`film part ${index}: ${answer.status}`);
      const chunk = new Uint8Array(await answer.arrayBuffer()).subarray(at % part, end + 1 - index * part);
      at += chunk.length;
      stream.enqueue(chunk);
      if (at > end) stream.close();
    },
  });
  return new Response(request.method === "HEAD" ? null : body.pipeThrough(new FixedLengthStream(end - start + 1)), {
    status: range ? 206 : 200,
    headers: {
      "content-type": "video/mp4",
      "accept-ranges": "bytes",
      "cache-control": "public, max-age=86400",
      ...(range && { "content-range": `bytes ${start}-${end}/${size}` }),
    },
  });
}
