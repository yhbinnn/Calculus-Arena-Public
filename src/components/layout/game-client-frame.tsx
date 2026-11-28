import type { ReactNode } from "react";
import {
  InterfaceSounds,
  SoundControls,
} from "@/components/audio/sound-controls";
import { MotionProvider } from "@/components/ui/motion-provider";
export function GameClientFrame({
  navigation,
  identity,
  eyebrow,
  title,
  children,
  authenticated = false,
}: {
  navigation: ReactNode;
  identity: ReactNode;
  eyebrow: string;
  title: string;
  children: ReactNode;
  authenticated?: boolean;
}) {
  return (
    <main
      id="main-content"
      className={`game-client page-width${authenticated ? " authenticated-client" : ""}`}
    >
      {authenticated && <InterfaceSounds />}
      <aside className="game-sidebar">{navigation}</aside>
      <div className="min-w-0 pb-8">
        <header className="game-client-header">
          <div>
            <p className="arena-label text-muted">{eyebrow}</p>
            <h1 className="mt-2 text-2xl font-bold tracking-tight">{title}</h1>
          </div>
          <div className="client-header-identity flex flex-wrap items-center gap-3">
            {identity}
            {authenticated && <SoundControls />}
          </div>
        </header>
        <MotionProvider>
          <div className="game-client-content mt-6">{children}</div>
        </MotionProvider>
      </div>
    </main>
  );
}
