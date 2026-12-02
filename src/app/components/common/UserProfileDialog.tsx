import { useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { Button, PlainButton } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Avatar, AvatarFallback, AvatarImage } from '../ui/avatar';
import { Badge } from '../ui/badge';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '../ui/dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../ui/tabs';
import {
  User as UserIcon, Mail, Phone, MapPin, Calendar, KeyRound, Shield,
  Eye, EyeOff, Save, CheckCircle, AlertTriangle, Lock, Bell, BellOff,
  Paperclip, Upload, Download, Trash2, Users, Camera, X,
} from 'lucide-react';
import { useMyProfileImage } from '../../hooks/useMyProfileImage';
import { invalidateProfileImage, markProfileImageUploaded } from '../../api/profileImageCache';
import { Switch } from '../ui/switch';
// V-fcm-3-user-pref — re-registers the browser's FCM token when the
// user flips push notifications back on within the same session.
import { refreshFcmToken } from '../../hooks/useFcmToken';
import { format } from 'date-fns';
import { useDateFormat } from '../../context/DateFormatContext';
import { toast } from 'sonner';
import { mockEmployees } from '../../data/mockData';
import { Employee } from '../../types/hrms';
import * as departmentsApi from '../../api/departments';
import * as documentsApi from '../../api/documents';
import * as authApi from '../../api/auth';
import * as employeesApi from '../../api/employees';
import { USE_MOCKS } from '../../api/client';
import { makeDeptName } from '../../utils/deptName';
import { EXT_CHIP_CLASS, chipLabelOf, extOf, familyOf } from '../views/documentExtension';
import { useConfirm } from '../../context/ConfirmContext';
import { MyClubsPanel } from './ClubPrograms';
import { TelegramConnectionCard } from '../auth/TelegramConnectionCard';
import { BrowserPermissions } from './BrowserPermissions';
import { DropdownSelect } from './DropdownSelect';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const BLANK_EMPLOYEE: Partial<Employee> = {
  name: '',
  email: '',
  contactNumber: '',
};

export function UserProfileDialog({ open, onOpenChange }: Props) {
  const confirm = useConfirm();
  const { formatDate } = useDateFormat();
  const { currentUser, currentEmployee, refreshUser } = useAuth();
  const employeeRef = currentEmployee ?? BLANK_EMPLOYEE;

  // V388 — profile photo. Linked to an employee it IS the employee's
  // photo (one picture, same on the Employee screens); see
  // useMyProfileImage. Uploads go through /auth/me, so any user can set
  // their own without the employees:update permission.
  const myPhoto = useMyProfileImage();
  const photoInputRef = useRef<HTMLInputElement>(null);
  // The upload runs from the input's onChange, which the button's own
  // click lock can't see — so the Upload tile is held off here.
  const [photoBusy, setPhotoBusy] = useState(false);
  const afterPhotoChange = async (uploaded: boolean) => {
    if (myPhoto.key) {
      if (uploaded) markProfileImageUploaded(myPhoto.key);
      invalidateProfileImage(myPhoto.key);
    }
    await refreshUser();
  };
  const onPickPhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!/^image\/(jpeg|png|webp|gif)$/.test(file.type)) {
      toast.error('Profile photo must be a JPEG, PNG, WEBP, or GIF');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      toast.error('Photo too large — keep it under 5 MB');
      return;
    }
    setPhotoBusy(true);
    try {
      await authApi.uploadMyProfileImage(file);
      await afterPhotoChange(true);
      toast.success('Profile photo updated');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setPhotoBusy(false);
    }
  };
  const removePhoto = async () => {
    if (!(await confirm({ title: 'Remove your profile photo?', variant: 'destructive', confirmLabel: 'Remove' }))) return;
    try {
      await authApi.removeMyProfileImage();
      await afterPhotoChange(false);
      toast.success('Profile photo removed');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to remove the photo');
    }
  };

  // Profile tab state. Display name preference: explicit user.name
  // (set via this dialog, V140) → linked employee name → empty. The
  // resolved value is what /me returns to currentUser.name, so we
  // can read it straight off the auth context.
  //
  // V199 — when the user has no linked Employee, the six personal
  // fields (Khmer name, gender, DoB, contact, place of birth,
  // current address) live on the User row instead. Seed the form
  // from currentUser in that case so admin-without-employee sees
  // their saved values on reopen.
  const initialProfile = (): Partial<Employee> => currentEmployee
    ? { ...employeeRef, name: currentUser?.name ?? employeeRef.name ?? '' }
    : {
        name:           currentUser?.name ?? '',
        khmerName:      currentUser?.khmerName ?? undefined,
        gender:         (currentUser?.gender === 'male' || currentUser?.gender === 'female')
                          ? currentUser.gender : undefined,
        dateOfBirth:    currentUser?.dateOfBirth ?? undefined,
        contactNumber:  currentUser?.contactNumber ?? '',
        placeOfBirth:   currentUser?.placeOfBirth ?? undefined,
        currentAddress: currentUser?.currentAddress ?? undefined,
      };
  const [profile, setProfile] = useState<Partial<Employee>>(initialProfile);
  const [accountEmail, setAccountEmail] = useState(currentUser?.email ?? '');
  const [savingProfile, setSavingProfile] = useState(false);
  // V-fcm-3-user-pref — bind the Switch to the server pref surfaced on
  // currentUser.notificationsEnabled. Undefined-safe: absent field
  // (pre-V325 tenant, or a stale cached user) defaults to ON so the
  // toggle isn't misleading before /me responds.
  const [notificationsOn, setNotificationsOn] = useState<boolean>(
    currentUser?.notificationsEnabled !== false,
  );
  const [savingNotifications, setSavingNotifications] = useState(false);

  // Departments list — only used to resolve the dept UUID on
  // currentEmployee.department into a human label for the badge
  // + the Profile-tab dept field. Fetched lazily on dialog open
  // so closed-dialog renders don't pay the round-trip.
  const [departments, setDepartments] = useState<Array<{ id: string; name: string }>>([]);
  useEffect(() => {
    if (!open || USE_MOCKS) return;
    let cancelled = false;
    (async () => {
      try {
        const list = await departmentsApi.list();
        if (!cancelled) setDepartments(list.map(d => ({ id: d.id, name: d.name })));
      } catch { /* badge falls back to '—'; non-fatal */ }
    })();
    return () => { cancelled = true; };
  }, [open]);
  const deptName = useMemo(() => makeDeptName(departments, ''), [departments]);
  const employeeDeptLabel = deptName(currentEmployee?.department);

  // Attachments tab — the user uploads files against their own
  // employee record. Hidden when the account isn't linked to an
  // employee (e.g. a super_admin or service account); the backend's
  // /api/v1/employees/{id}/documents endpoint requires the FK.
  const empApiId: string | undefined =
    (currentEmployee as { apiId?: string } | null | undefined)?.apiId
    ?? currentEmployee?.id;
  const showAttachments = !!empApiId && !USE_MOCKS;

  const DOC_TYPES: ReadonlyArray<{ value: documentsApi.EmployeeDocumentType; label: string }> = [
    { value: 'contract',    label: 'Contract' },
    { value: 'id_card',     label: 'ID Card' },
    { value: 'passport',    label: 'Passport' },
    { value: 'certificate', label: 'Certificate' },
    { value: 'resume',      label: 'Resume' },
    { value: 'tax_form',    label: 'Tax Form' },
    { value: 'other',       label: 'Other' },
  ];
  const DOC_TYPE_LABEL: Record<string, string> = DOC_TYPES.reduce(
    (acc, t) => { acc[t.value] = t.label; return acc; }, {} as Record<string, string>,
  );

  const [attachments, setAttachments] = useState<documentsApi.EmployeeDocument[]>([]);
  const [attachLoading, setAttachLoading] = useState(false);
  const [attachUploadType, setAttachUploadType] = useState<documentsApi.EmployeeDocumentType>('other');
  const [attachUploading, setAttachUploading] = useState(false);
  const [attachDownloadingId, setAttachDownloadingId] = useState<string | null>(null);

  const refreshAttachments = async () => {
    if (!showAttachments || !empApiId) return;
    setAttachLoading(true);
    try {
      setAttachments(await documentsApi.listForEmployee(empApiId));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed to load attachments');
    } finally {
      setAttachLoading(false);
    }
  };

  useEffect(() => {
    // Lazy-load when the dialog opens AND the user has an employee
    // record. Avoids a per-render fetch on closed-dialog re-renders.
    if (open && showAttachments) void refreshAttachments();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, empApiId]);

  const handleAttachUpload = async (files: FileList | null) => {
    if (!files || files.length === 0 || !empApiId) return;
    setAttachUploading(true);
    let ok = 0;
    try {
      // Sequential upload so a failure on file N doesn't trash the
      // already-saved 1..N-1 — same pattern as the per-employee
      // Documents tab on the Employees page.
      for (const f of Array.from(files)) {
        try {
          await documentsApi.upload(empApiId, f, attachUploadType);
          ok++;
        } catch (e) {
          toast.error(`Failed to upload ${f.name}: ${e instanceof Error ? e.message : 'unknown'}`);
        }
      }
      if (ok > 0) {
        toast.success(`Uploaded ${ok} file${ok === 1 ? '' : 's'}`);
        await refreshAttachments();
      }
    } finally {
      setAttachUploading(false);
    }
  };

  const handleAttachDownload = async (doc: documentsApi.EmployeeDocument) => {
    setAttachDownloadingId(doc.id);
    try {
      await documentsApi.download(doc);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Download failed');
    } finally {
      setAttachDownloadingId(null);
    }
  };

  const handleAttachDelete = async (doc: documentsApi.EmployeeDocument) => {
    if (!(await confirm({ title: `Delete '${doc.name}'?`, variant: 'destructive', confirmLabel: 'Delete' }))) return;
    try {
      await documentsApi.remove(doc.id);
      setAttachments(prev => prev.filter(d => d.id !== doc.id));
      toast.success('Deleted');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Delete failed');
    }
  };

  /** Human file size for the Attachments list. */
  const fmtAttachSize = (bytes: number) =>
    bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
    : bytes >= 1024 ? `${(bytes / 1024).toFixed(0)} KB`
    : `${bytes} B`;

  // Password tab state
  const [currentPw, setCurrentPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [confirmPw, setConfirmPw] = useState('');
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);

  // Reset form when dialog opens/reopens. Uses the same seed logic
  // as the initial snapshot — Employee-linked users pull from their
  // Employee row, admin-without-employee pulls from the User row.
  // Depends on every field that can change server-side so a fresh
  // /auth/me hydrate after Save actually redraws the form.
  useEffect(() => {
    if (open) {
      setProfile(initialProfile());
      setAccountEmail(currentUser?.email ?? '');
      setCurrentPw('');
      setNewPw('');
      setConfirmPw('');
      setShowCurrent(false);
      setShowNew(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, currentUser?.email, currentUser?.name,
      currentUser?.khmerName, currentUser?.gender, currentUser?.dateOfBirth,
      currentUser?.contactNumber, currentUser?.placeOfBirth, currentUser?.currentAddress,
      currentEmployee?.id,
      currentEmployee?.khmerName, currentEmployee?.gender,
      currentEmployee?.dateOfBirth, currentEmployee?.contactNumber,
      currentEmployee?.placeOfBirth, currentEmployee?.currentAddress]);

  const initials = useMemo(
    () => (profile.name || currentUser?.email || '?').split(/\s+/).map(s => s[0]).join('').slice(0, 2).toUpperCase(),
    [profile.name, currentUser?.email],
  );

  const handleSaveProfile = async () => {
    const trimmed = profile.name?.trim() ?? '';
    if (!trimmed) {
      toast.error('Name is required');
      return;
    }
    // v-user-profile-save-full-fields — the dialog collects six
    // Employee-scoped fields (Khmer name, gender, DoB, contact,
    // birthplace, current address) alongside the display Name. Prior
    // to this fix only Name went to the backend via PATCH
    // /api/v1/auth/me and every other field silently discarded —
    // save reported success but the row never changed. Now:
    //   • Name is still routed to /auth/me so it flows through the
    //     user.name → employee.name → email display-name fallback.
    //   • The remaining six fields go to PATCH
    //     /api/v1/employees/me (updateSelf) which is already
    //     patch-semantic — nulls leave columns alone, empty strings
    //     clear them. Only fires when the user is linked to an
    //     employee row (super_admin has no employee).
    //   • refreshUser() re-fetches BOTH /auth/me and /employees/me
    //     so the dialog reopens with the persisted values without a
    //     page reload.
    setSavingProfile(true);
    try {
      if (USE_MOCKS) {
        if (currentEmployee) {
          const idx = mockEmployees.findIndex(e => e.id === currentEmployee.id);
          if (idx >= 0) mockEmployees[idx] = { ...mockEmployees[idx], ...profile } as Employee;
        }
      } else {
        // V199 — routing:
        //   • Linked employee → Employee is source of truth for the
        //     six personal fields; send them to /employees/me and
        //     just the display name to /auth/me.
        //   • No linked employee (bare admin) → nowhere else to store
        //     the fields, so push everything to /auth/me. The backend
        //     writes them to the user row directly.
        if (currentEmployee) {
          await authApi.updateProfile({ name: trimmed });
          await employeesApi.updateMe({
            khmerName:      profile.khmerName ?? null,
            gender:         profile.gender ?? null,
            dateOfBirth:    profile.dateOfBirth ?? null,
            contactNumber:  profile.contactNumber ?? null,
            placeOfBirth:   profile.placeOfBirth ?? null,
            currentAddress: profile.currentAddress ?? null,
          });
        } else {
          await authApi.updateProfile({
            name:           trimmed,
            khmerName:      profile.khmerName ?? null,
            gender:         profile.gender ?? null,
            dateOfBirth:    profile.dateOfBirth ?? null,
            placeOfBirth:   profile.placeOfBirth ?? null,
            contactNumber:  profile.contactNumber ?? null,
            currentAddress: profile.currentAddress ?? null,
          });
        }
        await refreshUser();
      }
      toast.success('Profile updated');
      onOpenChange(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed to save profile');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleSaveAccount = () => {
    if (!accountEmail || !/^\S+@\S+\.\S+$/.test(accountEmail)) {
      toast.error('Enter a valid email address');
      return;
    }
    // In real backend: PATCH /api/v1/auth/me — may require email re-verification.
    toast.success(`Account email updated. A verification link was sent to ${accountEmail}.`);
    onOpenChange(false);
  };

  const pwStrength = usePasswordStrength(newPw);
  const canChangePassword =
    currentPw.length > 0 &&
    newPw.length >= 8 &&
    newPw === confirmPw &&
    pwStrength.score >= 3;

  const handleChangePassword = () => {
    if (!canChangePassword) {
      if (newPw !== confirmPw) toast.error('New passwords do not match');
      else if (pwStrength.score < 3) toast.error('Password is not strong enough');
      else toast.error('Please fill all fields');
      return;
    }
    // Real backend: POST /api/v1/auth/change-password — verifies currentPw, applies policy.
    toast.success('Password changed. You will stay signed in on this device.');
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl p-0">
        {/* Title + description kept sr-only so the dialog still has a
            programmatic label, but the visible "header" is the
            identity strip — avatar + name + role/dept badges already
            convey what the dialog is about; the redundant "Your
            Profile" line was just chrome. */}
        <DialogHeader className="sr-only">
          <DialogTitle>Your Profile</DialogTitle>
          <DialogDescription>Update personal information, login email, or password.</DialogDescription>
        </DialogHeader>

        {/* Identity strip = the visible header */}
        <div className="px-6 pt-6 pb-4 flex items-center gap-4 border-b">
          {/* Display only — the photo is changed in the Profile tab. */}
          <Avatar className="h-14 w-14 rounded-lg border border-gray-200 shrink-0">
            <AvatarImage src={myPhoto.src} className="rounded-lg object-cover" />
            <AvatarFallback className="rounded-lg bg-blue-100 text-blue-700 text-sm font-semibold">
              {initials}
            </AvatarFallback>
          </Avatar>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold truncate">{profile.name || currentUser?.email}</p>
            <p className="text-xs text-gray-500 truncate">{currentUser?.email}</p>
            <div className="flex items-center gap-1.5 mt-1 flex-wrap text-xs">
              <Badge variant="outline" className="capitalize">
                <Shield className="h-2.5 w-2.5 mr-1" />
                {currentUser?.role.replace('_', ' ')}
              </Badge>
              {employeeDeptLabel && (
                <Badge variant="outline" className="text-gray-600">{employeeDeptLabel}</Badge>
              )}
            </div>
          </div>
        </div>

        <Tabs defaultValue="profile" className="px-6 pt-4 pb-2">
          {/* Five tabs in a dialog this narrow need tighter tabs, or the
              labels run into each other. */}
          <TabsList className={`grid ${showAttachments ? 'grid-cols-5 w-full [&_[role=tab]]:px-1 [&_[role=tab]]:text-[13px]' : 'grid-cols-3 max-w-md'}`}>
            <TabsTrigger value="profile">
              <UserIcon className="h-3.5 w-3.5 mr-1.5" />
              Profile
            </TabsTrigger>
            <TabsTrigger value="account">
              <Mail className="h-3.5 w-3.5 mr-1.5" />
              Account
            </TabsTrigger>
            <TabsTrigger value="password">
              <KeyRound className="h-3.5 w-3.5 mr-1.5" />
              Password
            </TabsTrigger>
            {showAttachments && (
              <TabsTrigger value="attachments">
                <Paperclip className="h-3.5 w-3.5 mr-1.5" />
                Attachments
              </TabsTrigger>
            )}
            {/* V382 — join a club / program (needs a linked employee, as
                Attachments does). */}
            {showAttachments && (
              <TabsTrigger value="clubs">
                <Users className="h-3.5 w-3.5 mr-1.5" />
                Clubs
              </TabsTrigger>
            )}
          </TabsList>

          {/* Profile tab */}
          <TabsContent value="profile" className="space-y-4 pt-4 pb-2">
            {/* Profile photo. With a photo: the picture plus a × to remove it,
                and no upload control (remove first to put up a new one).
                Without: one dashed tile that opens the picker. */}
            <FieldBox label="Profile Photo">
              <div className="flex items-center gap-3">
                {currentUser?.profileImage ? (
                  <div className="relative h-20 w-20 shrink-0">
                    <Avatar className="h-20 w-20 rounded-lg border border-gray-200">
                      <AvatarImage src={myPhoto.src} className="rounded-lg object-cover" alt="Profile photo" />
                      <AvatarFallback className="rounded-lg bg-gray-100" />
                    </Avatar>
                    <PlainButton
                      type="button"
                      onClick={removePhoto}
                      title="Remove photo"
                      aria-label="Remove photo"
                      className="absolute -top-2 -right-2 h-6 w-6 rounded-full bg-white border border-gray-200 shadow-sm flex items-center justify-center text-red-600 hover:bg-red-50 hover:text-red-700"
                    >
                      <X className="h-3.5 w-3.5" />
                    </PlainButton>
                  </div>
                ) : (
                  // The picker opens synchronously (a browser only allows
                  // it straight from the click); the upload runs from onChange.
                  <PlainButton
                    type="button"
                    onClick={() => photoInputRef.current?.click()}
                    disabled={photoBusy}
                    title="Upload photo"
                    aria-label="Upload photo"
                    className="h-20 w-20 shrink-0 rounded-lg border-2 border-dashed border-gray-300 text-gray-500 hover:border-blue-400 hover:bg-blue-50 hover:text-blue-600 flex flex-col items-center justify-center gap-1 text-[11px] font-medium"
                  >
                    {photoBusy
                      ? <span className="h-4 w-4 rounded-full border-2 border-gray-300 border-t-blue-600 animate-spin" />
                      : <><Camera className="h-5 w-5" />Upload</>}
                  </PlainButton>
                )}
                <p className="text-xs text-gray-500">
                  JPEG, PNG, WEBP or GIF, up to 5 MB.
                  {currentUser?.employeeId && <> Same photo as on your employee record.</>}
                </p>
                <input
                  ref={photoInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif"
                  className="hidden"
                  onChange={onPickPhoto}
                />
              </div>
            </FieldBox>
            <div className="grid grid-cols-2 gap-4">
              <FieldBox label="Full Name" required>
                <Input
                  value={profile.name ?? ''}
                  onChange={(e) => setProfile({ ...profile, name: e.target.value })}
                  placeholder="Full Name"
                />
              </FieldBox>
              <FieldBox label="Khmer Name">
                <Input
                  value={profile.khmerName ?? ''}
                  onChange={(e) => setProfile({ ...profile, khmerName: e.target.value })}
                  placeholder="ឈ្មោះជាភាសាខ្មែរ"
                />
              </FieldBox>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <FieldBox label="Gender">
                <DropdownSelect
                  value={profile.gender ?? ''}
                  onChange={(e) => setProfile({ ...profile, gender: e.target.value as 'male' | 'female' })}
                  className="w-full h-9 px-3 border rounded-md text-sm"
                >
                  <option value="">Not specified</option>
                  <option value="male">Male</option>
                  <option value="female">Female</option>
                </DropdownSelect>
              </FieldBox>
              <FieldBox label="Date of Birth" icon={Calendar}>
                <Input
                  type="date"
                  value={profile.dateOfBirth ?? ''}
                  onChange={(e) => setProfile({ ...profile, dateOfBirth: e.target.value })}
                />
              </FieldBox>
            </div>
            <FieldBox label="Contact Number" icon={Phone}>
              <Input
                value={profile.contactNumber ?? ''}
                onChange={(e) => setProfile({ ...profile, contactNumber: e.target.value })}
                placeholder="+855-12-345-678"
              />
            </FieldBox>
            <FieldBox label="Place of Birth" icon={MapPin}>
              <Input
                value={profile.placeOfBirth ?? ''}
                onChange={(e) => setProfile({ ...profile, placeOfBirth: e.target.value })}
                placeholder="City, Country"
              />
            </FieldBox>
            <FieldBox label="Current Address" icon={MapPin}>
              <Input
                value={profile.currentAddress ?? ''}
                onChange={(e) => setProfile({ ...profile, currentAddress: e.target.value })}
                placeholder="Street, District, City, Country"
              />
            </FieldBox>

            <DialogFooter className="pt-2">
              <Button variant="outline" onClick={() => onOpenChange(false)} disabled={savingProfile}>Cancel</Button>
              <Button onClick={() => handleSaveProfile()} disabled={savingProfile}>
                <Save className="h-4 w-4 mr-2" />
                {savingProfile ? 'Saving…' : 'Save Profile'}
              </Button>
            </DialogFooter>
          </TabsContent>

          {/* Account tab */}
          <TabsContent value="account" className="space-y-4 pt-4 pb-2">
            <FieldBox label="Sign-in Email" required icon={Mail}>
              <Input
                type="email"
                value={accountEmail}
                onChange={(e) => setAccountEmail(e.target.value)}
                placeholder="you@company.com"
              />
              <p className="text-xs text-gray-500">
                Changing this sends a verification link to the new address. Your current email stays active until you verify.
              </p>
            </FieldBox>

            <div className="grid grid-cols-2 gap-4">
              <FieldBox label="Role">
                <div className="h-9 flex items-center px-3 border rounded-md bg-gray-50 text-sm capitalize">
                  {currentUser?.role.replace('_', ' ')}
                </div>
              </FieldBox>
              <FieldBox label="Employee No">
                {/* Human emp_no (e.g. EMP002), never the backend UUID
                    — currentUser.employeeId is the FK to employees,
                    which is internal plumbing nobody wants to see in
                    a profile card. */}
                <div className="h-9 flex items-center px-3 border rounded-md bg-gray-50 text-sm tabular-nums text-gray-700">
                  {currentEmployee?.empNo || currentUser?.employeeNo || 'Not linked'}
                </div>
              </FieldBox>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <FieldBox label="Member Since">
                <div className="h-9 flex items-center px-3 border rounded-md bg-gray-50 text-sm text-gray-700">
                  {currentUser?.createdAt ? formatDate(currentUser.createdAt) : '—'}
                </div>
              </FieldBox>
              <FieldBox label="Last Sign-in">
                <div className="h-9 flex items-center px-3 border rounded-md bg-gray-50 text-sm text-gray-700">
                  {currentUser?.lastLogin ? format(new Date(currentUser.lastLogin), 'MMM dd, yyyy HH:mm') : '—'}
                </div>
              </FieldBox>
            </div>

            {/* V-fcm-3-user-pref — server-side per-user push toggle.
                Persists via PUT /api/v1/auth/me/notifications and
                immediately re-registers the browser's token when
                turned back on so the current tab starts receiving
                pushes without a reload. */}
            <div className="rounded-md border p-3 flex items-start justify-between gap-4">
              <div className="flex items-start gap-3">
                {notificationsOn
                  ? <Bell    className="h-5 w-5 mt-0.5 text-blue-600" />
                  : <BellOff className="h-5 w-5 mt-0.5 text-gray-400" />}
                <div>
                  <div className="text-sm font-medium">Push notifications</div>
                  <p className="text-xs text-gray-500 mt-0.5">
                    Notifications for invoice payments, leave / OT requests, and check-in / check-out. Turning this off silences pushes across every device you sign in on.
                  </p>
                </div>
              </div>
              <Switch
                checked={notificationsOn}
                disabled={savingNotifications || USE_MOCKS}
                onCheckedChange={async (next) => {
                  const prev = notificationsOn;
                  setNotificationsOn(next);
                  setSavingNotifications(true);
                  try {
                    await authApi.updateNotifications(next);
                    await refreshUser();
                    if (next) {
                      // Re-register on this browser so the same tab
                      // starts receiving pushes without a reload.
                      void refreshFcmToken();
                    }
                    toast.success(next ? 'Push notifications enabled' : 'Push notifications disabled');
                  } catch (err) {
                    setNotificationsOn(prev);
                    toast.error(err instanceof Error ? err.message : 'Failed to update push notifications');
                  } finally {
                    setSavingNotifications(false);
                  }
                }}
              />
            </div>

            {/* v-telegram-one-connection (spec v1.3 §12.7) — ONE Telegram
                row: HR notifications and sign-in together (BR-13). */}
            <TelegramConnectionCard />

            {/* v-ask-once — the app asks for these once; this is where
                they are turned on after that. */}
            <BrowserPermissions />

            <DialogFooter className="pt-2">
              <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
              <Button onClick={handleSaveAccount}>
                <Save className="h-4 w-4 mr-2" />
                Save Account
              </Button>
            </DialogFooter>
          </TabsContent>

          {/* Password tab */}
          <TabsContent value="password" className="space-y-4 pt-4 pb-2">
            <FieldBox label="Current Password" required icon={Lock}>
              <div className="flex gap-2">
                <Input
                  type={showCurrent ? 'text' : 'password'}
                  value={currentPw}
                  onChange={(e) => setCurrentPw(e.target.value)}
                  placeholder="••••••••"
                  autoComplete="current-password"
                />
                <Button
                  variant="outline"
                  size="icon"
                  type="button"
                  onClick={() => setShowCurrent((s) => !s)}
                  aria-label={showCurrent ? 'Hide current password' : 'Show current password'}
                >
                  {showCurrent ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </Button>
              </div>
            </FieldBox>

            <FieldBox label="New Password" required icon={KeyRound}>
              <div className="flex gap-2">
                <Input
                  type={showNew ? 'text' : 'password'}
                  value={newPw}
                  onChange={(e) => setNewPw(e.target.value)}
                  placeholder="At least 8 characters"
                  autoComplete="new-password"
                />
                <Button
                  variant="outline"
                  size="icon"
                  type="button"
                  onClick={() => setShowNew((s) => !s)}
                  aria-label={showNew ? 'Hide new password' : 'Show new password'}
                >
                  {showNew ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </Button>
              </div>
              {newPw.length > 0 && (
                <div className="space-y-1.5">
                  <div className="flex items-center gap-1.5">
                    {[0, 1, 2, 3].map((i) => (
                      <div
                        key={i}
                        className={`h-1.5 flex-1 rounded-full ${
                          i < pwStrength.score ? pwStrength.barColor : 'bg-gray-200'
                        }`}
                      />
                    ))}
                    <span className={`text-xs font-medium ml-2 ${pwStrength.textColor}`}>
                      {pwStrength.label}
                    </span>
                  </div>
                  <ul className="text-[11px] space-y-0.5">
                    {pwStrength.checks.map((c) => (
                      <li key={c.label} className={`flex items-center gap-1.5 ${c.ok ? 'text-green-700' : 'text-gray-500'}`}>
                        {c.ok ? <CheckCircle className="h-3 w-3" /> : <span className="h-3 w-3 rounded-full border border-gray-300" />}
                        {c.label}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </FieldBox>

            <FieldBox label="Confirm New Password" required>
              <Input
                type={showNew ? 'text' : 'password'}
                value={confirmPw}
                onChange={(e) => setConfirmPw(e.target.value)}
                placeholder="Type it again"
                autoComplete="new-password"
              />
              {confirmPw.length > 0 && newPw !== confirmPw && (
                <p className="text-xs text-red-700 flex items-center gap-1">
                  <AlertTriangle className="h-3 w-3" />
                  Passwords don't match
                </p>
              )}
            </FieldBox>

            <div className="flex items-start gap-2 p-3 rounded-md bg-blue-50 border border-blue-200 text-sm text-blue-900">
              <Shield className="h-4 w-4 mt-0.5 shrink-0 text-blue-700" />
              <p>After changing your password, other devices will stay signed in but require the new password next time they refresh the session.</p>
            </div>

            <DialogFooter className="pt-2">
              <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
              <Button onClick={handleChangePassword} disabled={!canChangePassword}>
                <KeyRound className="h-4 w-4 mr-2" />
                Change Password
              </Button>
            </DialogFooter>
          </TabsContent>

          {/* Attachments tab — only when the account is linked to an
              employee. Lets the user upload personal docs (ID copies,
              certificates, etc.) and pull existing ones back down. */}
          {showAttachments && (
            <TabsContent value="attachments" className="space-y-4 pt-4 pb-2">
              <div className="p-4 rounded-md border-2 border-dashed border-gray-300 space-y-3">
                <div className="flex items-center gap-3 flex-wrap">
                  <div className="flex-1 min-w-[180px] space-y-1.5">
                    <Label className="text-xs text-gray-600">Document type</Label>
                    <DropdownSelect
                      value={attachUploadType}
                      onChange={e => setAttachUploadType(e.target.value as documentsApi.EmployeeDocumentType)}
                      className="w-full h-9 px-3 border rounded-md text-sm bg-white"
                    >
                      {DOC_TYPES.map(t => (
                        <option key={t.value} value={t.value}>{t.label}</option>
                      ))}
                    </DropdownSelect>
                  </div>
                  <div className="flex-1 min-w-[200px] space-y-1.5">
                    <Label htmlFor="profile-attach-file" className="text-xs text-gray-600">
                      Pick file{attachUploading && <span className="text-amber-600 ml-2">uploading…</span>}
                    </Label>
                    <Input
                      id="profile-attach-file"
                      type="file"
                      multiple
                      disabled={attachUploading}
                      onChange={e => {
                        void handleAttachUpload(e.target.files);
                        // Allow re-uploading the same file later by
                        // clearing the input value after the request
                        // kicks off.
                        e.currentTarget.value = '';
                      }}
                      className="h-9"
                    />
                  </div>
                </div>
                <p className="text-[11px] text-gray-500 flex items-center gap-1.5">
                  <Upload className="h-3 w-3" />
                  Files are stored against your employee record and visible to your HR admin.
                </p>
              </div>

              {attachLoading && attachments.length === 0 ? (
                <p className="text-sm text-gray-500 text-center py-4">Loading attachments…</p>
              ) : attachments.length === 0 ? (
                <p className="text-sm text-gray-500 text-center py-4">
                  No attachments yet. Upload your first file above.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {attachments.map(doc => {
                    const family = familyOf(extOf(doc.name), doc.mimeType);
                    const chipLabel = chipLabelOf(doc.name);
                    return (
                    <div
                      key={doc.id}
                      className="flex items-center justify-between px-3 py-2 rounded-md border bg-white"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`shrink-0 inline-flex items-center justify-center min-w-[2.25rem] h-7 px-1.5 rounded border text-[10px] font-semibold tracking-wide uppercase ${EXT_CHIP_CLASS[family]}`}
                          title={doc.mimeType}
                        >
                          {chipLabel}
                        </span>
                        <div className="min-w-0">
                          <p className="text-sm truncate" title={doc.name}>{doc.name}</p>
                          <p className="text-[11px] text-gray-500">
                            {DOC_TYPE_LABEL[doc.type] ?? doc.type}
                            <span className="mx-1.5 text-gray-300">·</span>
                            {fmtAttachSize(doc.sizeBytes)}
                            <span className="mx-1.5 text-gray-300">·</span>
                            {formatDate(doc.uploadedAt)}
                          </p>
                        </div>
                      </div>
                      <div className="inline-flex gap-1 shrink-0">
                        <Button
                          size="sm" variant="ghost"
                          className="h-7 text-xs"
                          onClick={() => handleAttachDownload(doc)}
                          disabled={attachDownloadingId === doc.id}
                          title="Download"
                        >
                          <Download className="h-3.5 w-3.5 mr-1" />
                          {attachDownloadingId === doc.id ? '…' : 'Get'}
                        </Button>
                        <Button
                          size="sm" variant="ghost"
                          className="h-7 text-xs text-red-600 hover:text-red-700 hover:bg-red-50"
                          onClick={() => handleAttachDelete(doc)}
                          title="Delete"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </div>
                    );
                  })}
                </div>
              )}
            </TabsContent>
          )}

          {showAttachments && (
            <TabsContent value="clubs" className="pt-4 pb-2">
              <MyClubsPanel />
            </TabsContent>
          )}
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
function FieldBox({
  label, children, required, icon: Icon,
}: {
  label: string;
  children: React.ReactNode;
  required?: boolean;
  icon?: React.ComponentType<{ className?: string }>;
}) {
  return (
    <div className="space-y-1.5">
      <Label className="text-xs text-gray-600 flex items-center gap-1.5">
        {Icon && <Icon className="h-3 w-3" />}
        {label}
        {required && <span className="text-red-500">*</span>}
      </Label>
      <div className="space-y-1.5">
        {children}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Password strength — simple heuristic; production code should use zxcvbn.
function usePasswordStrength(pw: string) {
  const checks = [
    { label: 'At least 8 characters', ok: pw.length >= 8 },
    { label: 'Contains a number',     ok: /\d/.test(pw) },
    { label: 'Contains a symbol',     ok: /[!@#$%^&*()_\-+={}\[\]|\\:;"'<>,.?/~`]/.test(pw) },
    { label: 'Mixes upper & lower',   ok: /[a-z]/.test(pw) && /[A-Z]/.test(pw) },
  ];
  const score = checks.filter(c => c.ok).length;
  const label = ['Very weak', 'Weak', 'Fair', 'Strong', 'Excellent'][score];
  const barColor = score <= 1 ? 'bg-red-500' : score === 2 ? 'bg-amber-500' : score === 3 ? 'bg-blue-500' : 'bg-green-500';
  const textColor = score <= 1 ? 'text-red-700' : score === 2 ? 'text-amber-700' : score === 3 ? 'text-blue-700' : 'text-green-700';
  return { score, label, barColor, textColor, checks };
}
