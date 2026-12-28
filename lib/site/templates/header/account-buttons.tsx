"use client";

import { getPublicMessages } from "@/lib/i18n/public-messages";
import { usePresentationLocale } from "@/components/public/presentation-locale";
import { useAccount } from "@/components/public/behaviour/use-account";
import Link from "next/link";
import { LogOut, UserCircle } from "lucide-react";
import { Button } from "@/lib/site/parts.generated";

interface HeaderAuthControlsProps {
  variant?: "desktop" | "mobile";
  onNavigate?: () => void;
}

export function HeaderAuthControls({
  variant = "desktop",
  onNavigate,
}: HeaderAuthControlsProps) {
  const { locale } = usePresentationLocale();
  const messages = getPublicMessages(locale).chrome;
  const { checking, signedIn, name, signingOut, signOut } =
    useAccount(onNavigate);
  const isMobile = variant === "mobile";

  if (checking) {
    return isMobile ? (
      <output
        aria-label={messages.checkingSession}
        className="block h-9 w-full rounded-md bg-surface-2"
      />
    ) : (
      // As wide as "Sign in": a signed-out visitor sees no change of width.
      <output
        aria-label={messages.checkingSession}
        className="flex rounded-md bg-surface-2"
      >
        <Button asChild size="sm" variant="outline" className="invisible">
          <span>{messages.signIn}</span>
        </Button>
      </output>
    );
  }

  if (!signedIn) {
    return (
      <Button
        asChild
        size={isMobile ? "default" : "sm"}
        variant="outline"
        className={isMobile ? "w-full" : undefined}
      >
        <Link href="/sign-in" onClick={onNavigate}>
          {messages.signIn}
        </Link>
      </Button>
    );
  }

  const displayName = name ?? messages.loggedIn;

  if (isMobile) {
    return (
      <div className="flex flex-col gap-stack">
        <div className="rounded-md border border-border bg-surface-2 px-stack py-stack">
          <p className="text-caption text-on-surface-muted">{messages.signedInAs}</p>
          <p className="truncate text-sm font-medium text-on-surface">
            {displayName}
          </p>
        </div>
        <Button asChild variant="outline" className="w-full justify-start">
          <Link href="/admin" onClick={onNavigate}>
            <UserCircle className="size-4" />
            {messages.admin}
          </Link>
        </Button>
        <Button
          type="button"
          variant="destructive"
          className="w-full justify-start"
          onClick={signOut}
          disabled={signingOut}
        >
          <LogOut className="size-4" />
          {signingOut ? messages.signingOut : messages.logOut}
        </Button>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-2">
      <Button asChild size="sm" variant="ghost" className="max-w-32 shrink xl:max-w-44 px-2">
        <Link href="/admin" title={displayName}>
          <UserCircle className="size-4" />
          {/* Not `truncate`: its unbroken line would keep the row from shrinking. */}
          <span className="line-clamp-1 break-all whitespace-normal">{displayName}</span>
        </Link>
      </Button>
      <Button
        type="button"
        size="icon-sm"
        variant="outline"
        aria-label={messages.logOut}
        onClick={signOut}
        disabled={signingOut}
      >
        <LogOut className="size-4" />
      </Button>
    </div>
  );
}
