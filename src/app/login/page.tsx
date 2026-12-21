import { LoginForm } from "./login-form";

export const metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string; mode?: string }> }) {
  const { next, mode } = await searchParams;
  return (
    <main className="min-h-dvh grid lg:grid-cols-[1.1fr_1fr]">
      <section className="bg-ink text-steel px-6 py-10 lg:p-16 flex flex-col justify-between gap-12">
        <div className="flex items-center gap-3">
          <ShelfMark />
          <span className="t-label text-steel/80">SHELVES by GULP</span>
        </div>
        <div>
          <p className="t-shout text-[clamp(3.5rem,11vw,8.5rem)]">
            Count it.<br />Report it.<br /><span className="text-orange">Receive it.</span>
          </p>
          <p className="mt-8 max-w-md text-steel/75 text-lg">
            One stock ledger for the whole café, kept honest by the people who handle the stock.
          </p>
        </div>
      </section>
      <section className="px-6 py-10 lg:p-16 flex items-center">
        <LoginForm next={next ?? "/"} initialMode={mode === "signup" ? "signup" : "signin"} />
      </section>
    </main>
  );
}

function ShelfMark() {
  return (
    <svg width="28" height="28" viewBox="0 0 64 64" aria-hidden>
      <rect x="10" y="16" width="44" height="6" rx="2" fill="currentColor" />
      <rect x="10" y="29" width="44" height="6" rx="2" fill="currentColor" />
      <rect x="10" y="42" width="44" height="6" rx="2" fill="#eb450d" />
    </svg>
  );
}
