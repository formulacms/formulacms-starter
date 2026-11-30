import type { useConfirm, usePrompt } from "@/components/providers/confirm-provider"

// PageEditor mounts the real RichTextEditor, which consumes both dialog hooks.
// Keep each host's confirmation controls while sharing the cancelled prompt.
export function createConfirmProviderMock(
  confirm: ReturnType<typeof useConfirm> = async () => true,
  prompt: ReturnType<typeof usePrompt> = async () => null,
) {
  return {
    useConfirm: () => confirm,
    usePrompt: () => prompt,
  }
}
