import "@fontsource-variable/outfit/index.css";

const brand = "Glitchless ";
const edition = "Build";

export function BuildBrand() {
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 font-build text-base font-extrabold tracking-tight">
      <img src="/glitchless/mark.svg" width="23" height="23" alt="" />
      <BuildWordmark />
    </span>
  );
}

export function BuildWordmark({ welcome = false }: { readonly welcome?: boolean }) {
  return (
    <span>
      {brand}
      <span className={welcome ? "text-build-mint" : "text-build-green dark:text-build-mint"}>
        {edition}
      </span>
    </span>
  );
}
