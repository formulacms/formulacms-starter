"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useMutation } from "convex/react";
import { useTranslations } from "next-intl";
import { api } from "@/convex/_generated/api";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { Loader2, Save } from "lucide-react";
import { toast } from "@/lib/toast";

interface Props {
  currentLocale: string;
  localeOptions: Array<{ code: string; label: string }>;
}

export function AccountLanguagePicker({ currentLocale, localeOptions }: Props) {
  const router = useRouter();
  const t = useTranslations("settings.account");
  const tCommon = useTranslations("settings.common");
  const [selected, setSelected] = useState(currentLocale);
  const [isSaving, setIsSaving] = useState(false);
  const [isPending, startTransition] = useTransition();
  const setAdminLocale = useMutation(api.cms.userPreferences.setAdminLocale);

  async function handleApply() {
    if (selected === currentLocale) return;
    setIsSaving(true);
    try {
      await setAdminLocale({ locale: selected });
      startTransition(() => {
        router.refresh();
      });
    } catch {
      toast.error(t("updateFailed"));
      setIsSaving(false);
    }
  }

  return (
    <div className="flex items-center gap-3">
      <Select value={selected} onValueChange={setSelected} disabled={isSaving || isPending}>
        <SelectTrigger className="w-64" aria-label={t("adminLanguage")}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent aria-label={t("adminLanguage")}>
          {localeOptions.map(({ code, label }) => (
            <SelectItem key={code} value={code}>
              {label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Button
        onClick={handleApply}
        disabled={isSaving || isPending || selected === currentLocale}
      >
        {isSaving ? (
          <Loader2 data-icon="inline-start" className="animate-spin" />
        ) : (
          <Save data-icon="inline-start" />
        )}
        {isSaving ? tCommon("saving") : tCommon("save")}
      </Button>
    </div>
  );
}
