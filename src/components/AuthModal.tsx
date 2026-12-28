import { AnimatePresence, motion } from 'framer-motion';
import {
  CheckCircle2,
  Loader2,
  Lock,
  LogIn,
  Mail,
  RefreshCw,
  ShieldCheck,
  UserPlus,
  X,
} from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { useFirebaseAuth } from './FirebaseProvider.tsx';

interface AuthModalProps {
  open: boolean;
  onClose: () => void;
  onSuccess?: (message: string) => void;
}

export function AuthModal({ open, onClose, onSuccess }: AuthModalProps) {
  const {
    user,
    authBusy,
    authError,
    clearAuthError,
    signInWithGoogle,
    signInWithEmail,
    registerWithEmail,
    resendVerification,
    refreshVerification,
  } = useFirebaseAuth();

  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  const switchMode = (next: 'login' | 'register') => {
    setMode(next);
    setLocalError(null);
    setInfoMsg(null);
    clearAuthError();
  };

  const handleGoogle = async () => {
    setLocalError(null);
    setInfoMsg(null);
    const ok = await signInWithGoogle();
    if (ok) {
      onSuccess?.('Signed in with Google. Firestore real-time sync active.');
      onClose();
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    setInfoMsg(null);

    const cleanEmail = email.trim();
    if (!cleanEmail || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(cleanEmail)) {
      setLocalError('Enter a valid email address.');
      return;
    }
    if (password.length < 6) {
      setLocalError('Password must be at least 6 characters.');
      return;
    }
    if (mode === 'register' && name.trim().length < 1) {
      setLocalError('Enter your display name.');
      return;
    }

    if (mode === 'login') {
      const ok = await signInWithEmail(cleanEmail, password);
      if (ok) {
        onSuccess?.('Signed in successfully. Firestore real-time sync active.');
        onClose();
      }
    } else {
      const ok = await registerWithEmail(name, cleanEmail, password);
      if (ok) {
        setInfoMsg(
          'Account created! A verification email was sent—verify your inbox to enable saving records to Firestore.',
        );
      }
    }
  };

  const handleResend = async () => {
    setInfoMsg(null);
    await resendVerification();
    setInfoMsg('Verification email re-sent. Check your inbox and spam folder.');
  };

  const handleRefresh = async () => {
    const verified = await refreshVerification();
    if (verified) {
      onSuccess?.('Email verified! Cloud CRUD persistence is now unlocked.');
      onClose();
    } else {
      setLocalError('Email is still unverified. Click the link in your inbox, then refresh again.');
    }
  };

  const displayedError = localError || authError;
  const needsVerification = Boolean(user && !user.emailVerified);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="auth-modal-title"
          onClick={onClose}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={{ duration: 0.18 }}
            onClick={(e) => e.stopPropagation()}
            className="sonar-panel w-full max-w-md rounded-lg p-5 shadow-[0_0_50px_rgba(0,255,102,0.14)]"
          >
            <div className="flex items-start justify-between gap-3 border-b border-[#00FF66]/20 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 items-center justify-center rounded border border-[#00FF66]/45 bg-[#00FF66]/10 text-[#00FF66]">
                  <Lock className="h-4 w-4" />
                </div>
                <div>
                  <h2 id="auth-modal-title" className="text-sm font-bold text-[#E6F8EC]">
                    {needsVerification
                      ? 'Verify Operator Email'
                      : mode === 'login'
                        ? 'Operator Sign In'
                        : 'Create Operator Account'}
                  </h2>
                  <p className="font-mono text-[10.5px] text-[#7A9E86]">
                    Firebase Authentication · Private Firestore Workspace
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="rounded p-1 text-[#7A9E86] transition-colors hover:bg-[#00FF66]/10 hover:text-[#E6F8EC] cursor-pointer"
                aria-label="Close authentication modal"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {needsVerification ? (
              <div className="mt-4 space-y-3 font-mono text-xs">
                <div className="rounded-md border border-[#FFB703]/45 bg-[#1a1304]/85 p-3 text-[#FFE08A]">
                  Signed in as <strong>{user?.email}</strong>. Firestore security rules require a
                  verified email before creating, updating, or deleting records.
                </div>
                {infoMsg && (
                  <div className="flex items-center gap-2 rounded border border-[#00FF66]/40 bg-[#00FF66]/10 px-3 py-2 text-[11px] text-[#9EF7C0]">
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#00FF66]" />
                    <span>{infoMsg}</span>
                  </div>
                )}
                {displayedError && (
                  <div className="rounded border border-[#FF3355]/50 bg-[#FF3355]/12 px-3 py-2 text-[11px] text-[#FF859A]">
                    {displayedError}
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    disabled={authBusy}
                    onClick={handleRefresh}
                    className="flex flex-1 items-center justify-center gap-1.5 rounded-md border border-[#00FF66]/60 bg-[#00FF66]/18 px-3 py-2 text-xs font-semibold text-[#00FF66] hover:bg-[#00FF66]/28 disabled:opacity-50 cursor-pointer"
                  >
                    {authBusy ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="h-3.5 w-3.5" />
                    )}
                    I&apos;ve Verified
                  </button>
                  <button
                    type="button"
                    disabled={authBusy}
                    onClick={handleResend}
                    className="flex items-center justify-center gap-1.5 rounded-md border border-[#00FF66]/25 bg-[#040c06] px-3 py-2 text-xs text-[#C3E6CE] hover:border-[#00FF66]/50 disabled:opacity-50 cursor-pointer"
                  >
                    <Mail className="h-3.5 w-3.5" />
                    Resend
                  </button>
                </div>
              </div>
            ) : (
              <div className="mt-4 space-y-4">
                {/* Google Sign-In */}
                <button
                  type="button"
                  disabled={authBusy}
                  onClick={handleGoogle}
                  className="flex w-full items-center justify-center gap-2 rounded-md border border-[#00FF66]/55 bg-[#00FF66]/14 px-4 py-2.5 text-xs font-bold text-[#00FF66] transition-colors hover:bg-[#00FF66]/24 disabled:opacity-50 cursor-pointer"
                >
                  {authBusy ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <ShieldCheck className="h-4 w-4" />
                  )}
                  Continue with Google (Instant Verified)
                </button>

                <div className="flex items-center gap-3 font-mono text-[10px] text-[#5C8069]">
                  <span className="h-px flex-1 bg-[#00FF66]/15" />
                  <span>OR EMAIL &amp; PASSWORD</span>
                  <span className="h-px flex-1 bg-[#00FF66]/15" />
                </div>

                {/* Tab toggle */}
                <div className="grid grid-cols-2 gap-1 rounded-md border border-[#00FF66]/20 bg-[#020603] p-1 font-mono text-[11px]">
                  <button
                    type="button"
                    onClick={() => switchMode('login')}
                    className={`rounded px-3 py-1.5 font-semibold transition-colors cursor-pointer ${
                      mode === 'login'
                        ? 'bg-[#00FF66]/16 text-[#00FF66]'
                        : 'text-[#7A9E86] hover:text-[#E6F8EC]'
                    }`}
                  >
                    Sign In
                  </button>
                  <button
                    type="button"
                    onClick={() => switchMode('register')}
                    className={`rounded px-3 py-1.5 font-semibold transition-colors cursor-pointer ${
                      mode === 'register'
                        ? 'bg-[#00FF66]/16 text-[#00FF66]'
                        : 'text-[#7A9E86] hover:text-[#E6F8EC]'
                    }`}
                  >
                    Register
                  </button>
                </div>

                <form onSubmit={handleSubmit} className="space-y-3">
                  {mode === 'register' && (
                    <div>
                      <label
                        htmlFor="auth-display-name"
                        className="mb-1 block font-mono text-[10.5px] text-[#84A98F]"
                      >
                        Display Name
                      </label>
                      <input
                        id="auth-display-name"
                        type="text"
                        maxLength={120}
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder="e.g., Alex Rivera"
                        className="w-full rounded-md border border-[#00FF66]/25 bg-[#030804] px-3 py-2 font-mono text-xs text-[#E6F8EC] placeholder:text-[#4D7059] focus:border-[#00FF66] focus:outline-none"
                      />
                    </div>
                  )}

                  <div>
                    <label
                      htmlFor="auth-email"
                      className="mb-1 block font-mono text-[10.5px] text-[#84A98F]"
                    >
                      Email Address
                    </label>
                    <input
                      id="auth-email"
                      type="email"
                      maxLength={320}
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="operator@example.com"
                      className="w-full rounded-md border border-[#00FF66]/25 bg-[#030804] px-3 py-2 font-mono text-xs text-[#E6F8EC] placeholder:text-[#4D7059] focus:border-[#00FF66] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="auth-password"
                      className="mb-1 block font-mono text-[10.5px] text-[#84A98F]"
                    >
                      Password
                    </label>
                    <input
                      id="auth-password"
                      type="password"
                      minLength={6}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Minimum 6 characters"
                      className="w-full rounded-md border border-[#00FF66]/25 bg-[#030804] px-3 py-2 font-mono text-xs text-[#E6F8EC] placeholder:text-[#4D7059] focus:border-[#00FF66] focus:outline-none"
                    />
                  </div>

                  {displayedError && (
                    <div className="rounded border border-[#FF3355]/50 bg-[#FF3355]/12 px-3 py-2 font-mono text-[11px] leading-relaxed text-[#FF859A]">
                      {displayedError}
                    </div>
                  )}

                  {infoMsg && (
                    <div className="rounded border border-[#00FF66]/40 bg-[#00FF66]/10 px-3 py-2 font-mono text-[11px] leading-relaxed text-[#9EF7C0]">
                      {infoMsg}
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={authBusy}
                    className="flex w-full items-center justify-center gap-1.5 rounded-md border border-[#00FF66]/50 bg-[#08190d] px-4 py-2 text-xs font-semibold text-[#E6F8EC] transition-colors hover:border-[#00FF66] hover:text-[#00FF66] disabled:opacity-50 cursor-pointer"
                  >
                    {authBusy ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : mode === 'login' ? (
                      <LogIn className="h-3.5 w-3.5" />
                    ) : (
                      <UserPlus className="h-3.5 w-3.5" />
                    )}
                    {mode === 'login' ? 'Sign In with Email' : 'Register Account'}
                  </button>
                </form>

                <p className="font-mono text-[10px] leading-relaxed text-[#5C8069]">
                  Accounts and saved records are scoped strictly to your UID in Cloud Firestore.
                </p>
              </div>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
