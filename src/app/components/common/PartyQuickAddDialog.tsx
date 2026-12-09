import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '../ui/dialog';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Loader2 } from 'lucide-react';
import { LEN, maskPhone, isPhone } from '../../utils/validation';

/**
 * v-party-quickadd — the inline "Add customer" / "Add vendor" flow behind
 * a document form's SearchablePicker: the picker's create row opens a
 * small Name + Phone dialog, Save creates the party and selects it.
 * One dialog for both, so a bill's "Add vendor" looks and behaves like
 * an invoice's "Add customer". Wrapped by useCustomerQuickAdd and
 * useVendorQuickAdd; use those.
 */
export interface PartyQuickAddRow {
  id: string;
  name: string;
  phone?: string | null;
}

export interface UsePartyQuickAddOptions<T extends PartyQuickAddRow> {
  /** "customer" / "vendor" — the dialog's title, button and toasts. */
  noun: string;
  /** Creates the party from the typed name and optional phone. */
  create: (req: { name: string; phone?: string }) => Promise<T>;
  /** Runs after a successful create, before the picker resolves:
   *  add the row to the form's list so the picker shows it. */
  onCreated: (row: T) => void;
  /** Fires with the new party's id: the form selects it. */
  onSelect: (id: string) => void;
}

export interface UsePartyQuickAddResult {
  /** Wire this to SearchablePicker's `onCreate`. Opens the dialog with
   *  the picker's search text as the name; resolves to the new option
   *  on Save, rejects on Cancel so the picker stays open. */
  onCreate: (name: string) => Promise<{ value: string; label: string; secondary?: string }>;
  /** Mount once at the form root. */
  dialog: React.ReactNode;
}

export function usePartyQuickAdd<T extends PartyQuickAddRow>(
  opts: UsePartyQuickAddOptions<T>,
): UsePartyQuickAddResult {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [saving, setSaving] = useState(false);
  // One pending slot is enough: the dialog is modal.
  const pendingRef = useRef<{
    resolve: (v: { value: string; label: string; secondary?: string }) => void;
    reject: (e: Error) => void;
  } | null>(null);

  const onCreate = (seed: string) =>
    new Promise<{ value: string; label: string; secondary?: string }>((resolve, reject) => {
      pendingRef.current = { resolve, reject };
      setName(seed);
      setPhone('');
      setOpen(true);
    });

  const cancel = () => {
    if (pendingRef.current) {
      pendingRef.current.reject(new Error('cancelled'));
      pendingRef.current = null;
    }
    setOpen(false);
  };

  const save = async () => {
    const trimmed = name.trim();
    if (!trimmed) { toast.error('Name is required'); return; }
    if (!isPhone(phone)) { toast.error('Phone number looks wrong'); return; }
    setSaving(true);
    try {
      const created = await opts.create({ name: trimmed, phone: phone.trim() || undefined });
      opts.onCreated(created);
      opts.onSelect(created.id);
      toast.success(`Added ${created.name}`);
      pendingRef.current?.resolve({
        value: created.id,
        label: created.name,
        secondary: created.phone ?? undefined,
      });
      pendingRef.current = null;
      setOpen(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : `Failed to add ${opts.noun}`);
    } finally {
      setSaving(false);
    }
  };

  const dialog = (
    <Dialog open={open} onOpenChange={o => { if (!o) cancel(); else setOpen(o); }}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Add {opts.noun}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3 text-sm">
          <div>
            <Label className="text-xs">Name</Label>
            <Input
              value={name}
              onChange={e => setName(e.target.value)}
              className="h-9 mt-1"
              placeholder="Full name"
              maxLength={LEN.name}
              autoFocus
            />
          </div>
          <div>
            <Label className="text-xs">Phone (optional)</Label>
            <Input
              value={phone}
              onChange={e => setPhone(maskPhone(e.target.value))}
              className="h-9 mt-1"
              placeholder="012 345 678"
              type="tel"
              inputMode="tel"
              maxLength={LEN.phone}
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={cancel} disabled={saving}>Cancel</Button>
          <Button onClick={save} disabled={saving || !name.trim()}>
            {saving && <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />}
            Add {opts.noun}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );

  return { onCreate, dialog };
}
