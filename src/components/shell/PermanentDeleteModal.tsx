import { useEffect, useState } from "react";
import { RiDeleteBinLine, RiErrorWarningLine, RiShieldLine } from "@remixicon/react";
import {
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
} from "@/components/base/modal/modal";
import { Button } from "@/components/base/buttons/button";
import { Input } from "@/components/base/input/input";
import { toast } from "@/components/base/toast/toast";
import { useHarborStore } from "@/store/useHarborStore";
import { harborApi } from "@/lib/tauri";
import { formatBytes } from "@/lib/format";

export function PermanentDeleteModal({
  onExecuted,
}: {
  onExecuted: () => void;
}) {
  const open = useHarborStore((s) => s.permanentDeleteOpen);
  const summary = useHarborStore((s) => s.permanentDeleteSummary);
  const payload = useHarborStore((s) => s.permanentDeletePayload);
  const close = useHarborStore((s) => s.closePermanentDelete);
  const setScanState = useHarborStore((s) => s.setScanState);

  const [phrase, setPhrase] = useState("");
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setPhrase("");
      setErrorMsg(null);
    }
  }, [open]);

  const phraseValid = phrase.trim().toUpperCase() === "DELETE";

  const handleClose = () => {
    setPhrase("");
    setErrorMsg(null);
    close();
  };

  const executePermanent = async () => {
    if (!summary || busy) return;
    if (!phraseValid) {
      setErrorMsg('Type "DELETE" to confirm permanent removal.');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      const approvedPaths = new Set(summary.items.map((i) => i.path));
      const approvedPayload = payload.filter((it) => approvedPaths.has(it.path));
      const itemsToDelete =
        approvedPayload.length > 0
          ? approvedPayload
          : summary.items.map((it) => ({
              id: it.id,
              path: it.path,
              riskTier: it.riskTier,
              sizeBytes: Math.max(it.allocatedSize, it.logicalSize),
            }));
      const res = await harborApi.executeCleanup({
        items: itemsToDelete,
        mode: "PermanentDelete",
        confirmToken: summary.confirmToken,
        label: `Permanent Delete (${itemsToDelete.length} items)`,
      });
      const history = await harborApi.getAuditHistory();
      setScanState({ auditHistory: history });
      if (res.failedCount > 0 && res.succeededCount === 0) {
        const firstErr = res.outcomes.find((o) => o.error)?.error;
        toast.error(`Permanent delete failed for ${res.failedCount} item(s).`, {
          description: firstErr ?? undefined,
        });
      } else if (res.failedCount > 0) {
        const firstErr = res.outcomes.find((o) => o.error)?.error;
        toast.info(
          `Deleted ${res.succeededCount} item(s), ${res.failedCount} failed`,
          {
            description: `${formatBytes(res.reclaimedBytes)} freed permanently.${firstErr ? ` ${firstErr}` : ""}`,
          },
        );
      } else {
        toast.success(`Deleted ${res.succeededCount} item(s)`, {
          description: `${formatBytes(res.reclaimedBytes)} freed permanently.`,
        });
      }
      onExecuted();
      handleClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      isOpen={open && !!summary}
      onOpenChange={(next) => {
        if (!next && !busy) handleClose();
      }}
      role="alertdialog"
      size="md"
      isDismissable={!busy}
    >
      {summary ? (
        <>
          <ModalHeader
            title="Delete permanently?"
            description={`${summary.itemCount} item(s) · ${formatBytes(summary.totalAllocatedBytes)} will bypass the Bin and cannot be restored.`}
          />
          <ModalBody className="flex flex-col gap-4">
            {summary.items.length > 0 && (
              <div className="rounded-xl border border-separator-border bg-background-secondary-default/50 p-3">
                <div className="mb-1.5 text-caption-1-semibold text-text-secondary">
                  Items to delete
                </div>
                <ul className="space-y-1 text-caption-1-regular">
                  {summary.items.slice(0, 5).map((item) => (
                    <li key={item.id} className="flex items-baseline justify-between gap-2">
                      <span className="min-w-0 truncate text-text-primary">{item.name}</span>
                      <span className="shrink-0 font-mono text-text-tertiary tabular-nums">
                        {formatBytes(Math.max(item.allocatedSize, item.logicalSize))}
                      </span>
                    </li>
                  ))}
                  {summary.items.length > 5 && (
                    <li className="pt-0.5 text-text-tertiary">
                      and {summary.items.length - 5} more item(s)…
                    </li>
                  )}
                </ul>
              </div>
            )}

            {summary.blockedProtectedPaths.length > 0 && (
              <div className="flex items-start gap-2.5 rounded-xl border border-separator-border bg-status-yellow-background/50 p-3 text-body-2-regular text-status-yellow-text">
                <RiShieldLine className="mt-0.5 size-4 shrink-0" aria-hidden />
                <div>
                  <div className="font-medium">
                    {summary.blockedProtectedPaths.length} protected path(s) excluded
                  </div>
                  <div className="mt-0.5 opacity-90">
                    Protected system, Keychain, and application paths are blocked automatically.
                  </div>
                </div>
              </div>
            )}

            {summary.openHandles.length > 0 && (
              <div className="flex items-start gap-2.5 rounded-xl border border-separator-border bg-background-secondary-default p-3 text-body-2-regular text-text-secondary">
                <RiErrorWarningLine className="mt-0.5 size-4 shrink-0 text-status-orange-text" aria-hidden />
                <div className="min-w-0">
                  <div className="font-medium text-text-primary">
                    Some items are open in running apps
                  </div>
                  <ul className="mt-1 space-y-0.5 font-mono text-caption-1-regular">
                    {summary.openHandles.slice(0, 4).map((h, i) => (
                      <li key={`${h.pid}-${i}`} className="truncate">
                        {h.processName} (PID {h.pid}) — {h.path.split("/").pop()}
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            )}

            <p className="text-body-2-regular text-text-secondary">{summary.ssdNote}</p>

            <Input
              label='Type "DELETE" to confirm'
              placeholder="DELETE"
              value={phrase}
              onChange={(val) => {
                setPhrase(val);
                setErrorMsg(null);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && phraseValid) {
                  void executePermanent();
                }
              }}
              isInvalid={!!errorMsg}
              errorMessage={errorMsg ?? undefined}
            />
          </ModalBody>
          <ModalFooter>
            <Button variant="secondary" disabled={busy} onClick={handleClose}>
              Cancel
            </Button>
            <Button
              variant="danger"
              leadingIcon={RiDeleteBinLine}
              disabled={busy || !phraseValid}
              onClick={() => void executePermanent()}
            >
              {busy ? "Deleting…" : "Delete Permanently"}
            </Button>
          </ModalFooter>
        </>
      ) : null}
    </Modal>
  );
}
