export function MapStatus({ title, body }: { title: string; body: string }) {
  return (
    <main className="mx-auto grid min-h-dvh max-w-md place-items-center px-6 py-10">
      <div className="text-center">
        <h1 className="font-heading text-2xl">{title}</h1>
        <p className="mt-3 text-sm text-muted-foreground">{body}</p>
      </div>
    </main>
  );
}
