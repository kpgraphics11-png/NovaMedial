import React, { useState } from 'react';
import { api, hashPassword } from '../services/api.ts';
import { User } from '../types/index.ts';
import {
  validateEmailAddress,
  isIitdhEmail,
  resolveAppLogoUrl,
  NOVA_LOGO_FALLBACK_SVG
} from '../utils/socialLogic.ts';

// Clean standard human silhouette (Instagram / WhatsApp style)
export const DEFAULT_HUMAN_AVATAR = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='%239ca3af'%3E%3Cpath fill-rule='evenodd' d='M7.5 6a4.5 4.5 0 119 0 4.5 4.5 0 01-9 0zM3.751 20.105a8.25 8.25 0 0116.498 0 .75.75 0 01-.437.695A18.683 18.683 0 0112 22.5c-2.786 0-5.433-.608-7.812-1.7a.75.75 0 01-.437-.695z' clip-rule='evenodd' /%3E%3C/svg%3E";

interface AuthModalProps {
  onAuthSuccess: (user: User) => void;
  onShowToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export const AuthModal: React.FC<AuthModalProps> = ({
  onAuthSuccess,
  onShowToast
}) => {
  const [mode, setMode] = useState<'login' | 'signup' | 'request_access'>('login');
  const [showLoginPassword, setShowLoginPassword] = useState(false);
  const [showSignupPassword, setShowSignupPassword] = useState(false);
  const [showForgotPassword, setShowForgotPassword] = useState(false);
  const [loading, setLoading] = useState(false);

  // Login inputs (+ Step 2 Two-Step + Step 3 Triple Gmail OTP + Step 4 Fourth Gmail OTP)
  const [loginId, setLoginId] = useState('');
  const [loginPass, setLoginPass] = useState('');
  const [twoStepPromptUser, setTwoStepPromptUser] = useState<{
    uid?: string;
    username?: string;
    fullName?: string;
  } | null>(null);
  const [loginTwoStepPass, setLoginTwoStepPass] = useState('');
  const [showLoginTwoStepPassword, setShowLoginTwoStepPassword] = useState(false);

  const [adminGmailGate, setAdminGmailGate] = useState<{
    step: 'triple' | 'fourth';
    uid: string;
    username?: string;
    fullName?: string;
    maskedEmail: string;
    adminChallengeToken: string;
    hasFourthLayer?: boolean;
  } | null>(null);
  const [adminLayerEmail, setAdminLayerEmail] = useState('');
  const [adminLayerOtp, setAdminLayerOtp] = useState('');
  const [adminLayerOtpSent, setAdminLayerOtpSent] = useState(false);
  const [adminLayerPreviewCode, setAdminLayerPreviewCode] = useState('');
  const [sendingAdminLayerOtp, setSendingAdminLayerOtp] = useState(false);

  // Signup Multi-Step Flow:
  // 1 = Identify Email First -> 2 = Verify OTP Sent to Email -> 3 = Account Details, Password & 2-Step
  const [signupStep, setSignupStep] = useState<1 | 2 | 3>(1);
  const [email, setEmail] = useState('');
  const [identifiedInfo, setIdentifiedInfo] = useState<{
    email: string;
    provider?: string;
    mxVerified?: boolean;
    smtpConfigured?: boolean;
  } | null>(null);
  const [emailIdentifyError, setEmailIdentifyError] = useState<string | null>(null);
  const [emailIdentifyErrorReason, setEmailIdentifyErrorReason] = useState<string | null>(null);

  // Separate Non-@iitdh.ac.in Email Signup Request Section
  const [requestFullName, setRequestFullName] = useState('');
  const [requestEmail, setRequestEmail] = useState('');
  const [requestReason, setRequestReason] = useState('');
  const [submittingRequest, setSubmittingRequest] = useState(false);
  const [checkingRequestStatus, setCheckingRequestStatus] = useState(false);
  const [requestStatusInfo, setRequestStatusInfo] = useState<{
    email: string;
    status: 'none' | 'pending' | 'approved' | 'rejected' | 'direct_iitdh' | 'already_registered';
    message: string;
    adminNote?: string;
  } | null>(null);

  // Step 2: OTP state
  const [otpBoxes, setOtpBoxes] = useState(['', '', '', '', '', '']);
  const [dispatchedOtp, setDispatchedOtp] = useState('');
  const [otpDeliveryMode, setOtpDeliveryMode] = useState<'smtp' | 'preview'>('preview');
  const [verifiedOtp, setVerifiedOtp] = useState('');

  // Step 3: Profile details + Password + 2-Step Choice + Avatar
  const [fullName, setFullName] = useState('');
  const [username, setUsername] = useState('');
  const [phone, setPhone] = useState('');
  const [signupPass, setSignupPass] = useState('');
  const [allowTwoStepChoice, setAllowTwoStepChoice] = useState<'skip' | 'yes'>('skip');
  const [signupTwoStepPass, setSignupTwoStepPass] = useState('');
  const [showSignupTwoStepPassword, setShowSignupTwoStepPassword] = useState(false);
  const [profilePhoto, setProfilePhoto] = useState<string>(DEFAULT_HUMAN_AVATAR);
  const [hasCustomPhoto, setHasCustomPhoto] = useState(false);

  // Forgot Password Modal (with mandatory Gmail OTP)
  const [showForgotModal, setShowForgotModal] = useState(false);
  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotOtpSent, setForgotOtpSent] = useState(false);
  const [forgotOtp, setForgotOtp] = useState('');
  const [forgotPreviewCode, setForgotPreviewCode] = useState('');
  const [newPass, setNewPass] = useState('');

  // Handle Login (Step 1: Credentials -> Step 2: 2-Step -> Step 3: Triple Gmail OTP -> Step 4: Fourth Gmail OTP)
  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!loginId.trim() || !loginPass) {
      onShowToast('Please enter your username/Gmail and password', 'error');
      return;
    }
    if (twoStepPromptUser && !loginTwoStepPass.trim()) {
      onShowToast('Please enter your 2-Step Verification password', 'error');
      return;
    }
    if (adminGmailGate) {
      if (!adminLayerEmail.trim()) {
        onShowToast('Please enter your Admin verification Gmail address', 'error');
        return;
      }
      if (!adminLayerOtp.trim() || adminLayerOtp.trim().length < 6) {
        onShowToast('Please enter the 6-digit OTP sent to your Gmail', 'error');
        return;
      }
    }

    setLoading(true);
    try {
      const hashedPassword = await hashPassword(loginPass);
      const twoStepHash = twoStepPromptUser ? await hashPassword(loginTwoStepPass.trim()) : undefined;
      const res = await api.login(loginId, hashedPassword, {
        plainPassword: loginPass,
        twoStepPassword: twoStepPromptUser ? loginTwoStepPass.trim() : undefined,
        twoStepPasswordHash: twoStepHash,
        adminChallengeToken: adminGmailGate?.adminChallengeToken,
        tripleEmail: adminGmailGate?.step === 'triple' ? adminLayerEmail.trim().toLowerCase() : undefined,
        tripleOtp: adminGmailGate?.step === 'triple' ? adminLayerOtp.trim() : undefined,
        fourthEmail: adminGmailGate?.step === 'fourth' ? adminLayerEmail.trim().toLowerCase() : undefined,
        fourthOtp: adminGmailGate?.step === 'fourth' ? adminLayerOtp.trim() : undefined
      });

      if (res.requiresTwoStep) {
        setAdminGmailGate(null);
        setTwoStepPromptUser({
          uid: res.uid,
          username: res.username,
          fullName: res.fullName
        });
        setLoginTwoStepPass('');
        onShowToast('Enter your 2-Step Verification password to continue', 'info');
        return;
      }

      if (res.requiresTripleVerification && res.uid && res.adminChallengeToken) {
        setTwoStepPromptUser(null);
        setAdminGmailGate({
          step: 'triple',
          uid: res.uid,
          username: res.username,
          fullName: res.fullName,
          maskedEmail: res.maskedEmail || '',
          adminChallengeToken: res.adminChallengeToken,
          hasFourthLayer: res.hasFourthLayer
        });
        setAdminLayerEmail('');
        setAdminLayerOtp('');
        setAdminLayerOtpSent(false);
        setAdminLayerPreviewCode('');
        onShowToast('Layer 3 Required: Verify your Admin Triple Verification Gmail with OTP.', 'info');
        return;
      }

      if (res.requiresFourthVerification && res.uid && res.adminChallengeToken) {
        setTwoStepPromptUser(null);
        setAdminGmailGate({
          step: 'fourth',
          uid: res.uid,
          username: res.username,
          fullName: res.fullName,
          maskedEmail: res.maskedEmail || '',
          adminChallengeToken: res.adminChallengeToken
        });
        setAdminLayerEmail('');
        setAdminLayerOtp('');
        setAdminLayerOtpSent(false);
        setAdminLayerPreviewCode('');
        onShowToast('Layer 4 Required: Verify your Fourth Backup Gmail with OTP to unlock Admin.', 'info');
        return;
      }

      if (res.user) {
        setTwoStepPromptUser(null);
        setAdminGmailGate(null);
        setLoginTwoStepPass('');
        setAdminLayerEmail('');
        setAdminLayerOtp('');
        onShowToast(`Welcome back, @${res.user.username}!`, 'success');
        onAuthSuccess(res.user);
      }
    } catch (err: any) {
      onShowToast(err.message || 'Incorrect credentials', 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleSendAdminLayerOtp = async () => {
    if (!adminGmailGate) return;
    const clean = adminLayerEmail.trim().toLowerCase();
    if (!clean || !validateEmailAddress(clean)) {
      onShowToast('Please enter a valid Gmail address.', 'error');
      return;
    }
    setSendingAdminLayerOtp(true);
    try {
      const res = await api.sendAdminVerifyOtp({
        uid: adminGmailGate.uid,
        adminChallengeToken: adminGmailGate.adminChallengeToken,
        step: adminGmailGate.step,
        email: clean
      });
      setAdminLayerOtpSent(true);
      setAdminLayerPreviewCode(res.code || '');
      if (res.code && !adminLayerOtp.trim()) {
        setAdminLayerOtp(res.code);
      }
      onShowToast(res.message, res.emailSent ? 'success' : 'info');
    } catch (err: any) {
      onShowToast(err?.message || 'Could not send OTP to that Gmail.', 'error');
    } finally {
      setSendingAdminLayerOtp(false);
    }
  };

  const openRequestAccessSection = (prefillEmail?: string) => {
    const clean = (prefillEmail ?? email).trim().toLowerCase();
    setMode('request_access');
    setTwoStepPromptUser(null);
    setAdminGmailGate(null);
    setEmailIdentifyError(null);
    setEmailIdentifyErrorReason(null);
    if (clean) {
      setRequestEmail(clean);
      if (validateEmailAddress(clean)) {
        api.getEmailSignupRequestStatus(clean)
          .then((st) => {
            setRequestStatusInfo({
              email: st.email,
              status: st.status,
              message: st.message,
              adminNote: st.request?.adminNote
            });
          })
          .catch(() => {});
      }
    }
  };

  const handleSubmitEmailRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = requestEmail.trim().toLowerCase();
    const cleanName = requestFullName.trim();
    if (!cleanName || cleanName.length < 2) {
      onShowToast('Please enter your full name (at least 2 characters).', 'error');
      return;
    }
    if (!cleanEmail || !validateEmailAddress(cleanEmail)) {
      onShowToast('Please enter a valid email / Gmail address.', 'error');
      return;
    }

    setSubmittingRequest(true);
    try {
      const res = await api.requestEmailSignupAccess({
        email: cleanEmail,
        fullName: cleanName,
        reason: requestReason.trim()
      });
      setRequestStatusInfo({
        email: res.request?.email || cleanEmail,
        status: res.status,
        message: res.message,
        adminNote: res.request?.adminNote
      });
      onShowToast(res.message, res.status === 'approved' || res.status === 'direct_iitdh' ? 'success' : 'info');
    } catch (err: any) {
      onShowToast(err?.message || 'Could not submit email approval request.', 'error');
    } finally {
      setSubmittingRequest(false);
    }
  };

  const handleCheckEmailRequestStatus = async () => {
    const cleanEmail = requestEmail.trim().toLowerCase();
    if (!cleanEmail || !validateEmailAddress(cleanEmail)) {
      onShowToast('Enter a valid email address first to check approval status.', 'error');
      return;
    }
    setCheckingRequestStatus(true);
    try {
      const st = await api.getEmailSignupRequestStatus(cleanEmail);
      setRequestStatusInfo({
        email: st.email,
        status: st.status,
        message: st.message,
        adminNote: st.request?.adminNote
      });
      onShowToast(st.message, st.status === 'approved' || st.status === 'direct_iitdh' ? 'success' : st.status === 'rejected' ? 'error' : 'info');
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to check request status.', 'error');
    } finally {
      setCheckingRequestStatus(false);
    }
  };

  // Step 1: Identify Email First & Dispatch OTP
  const handleIdentifyAndSendOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = email.trim().toLowerCase();
    setEmailIdentifyError(null);
    setEmailIdentifyErrorReason(null);

    if (!cleanEmail) {
      const msg = 'Please enter your @iitdh.ac.in or Admin-approved email address first.';
      setEmailIdentifyError(msg);
      onShowToast(msg, 'error');
      return;
    }

    if (!validateEmailAddress(cleanEmail)) {
      const msg = 'Please enter a valid email address (e.g. student@iitdh.ac.in).';
      setEmailIdentifyError(msg);
      onShowToast(msg, 'error');
      return;
    }

    setLoading(true);
    try {
      // First identify the email (format, domain eligibility / Admin approval, MX check, ban & duplicate check)
      const identified = await api.identifyEmail(cleanEmail, 'signup');
      setIdentifiedInfo({
        email: identified.email,
        provider: identified.provider,
        mxVerified: identified.mxVerified,
        smtpConfigured: identified.smtpConfigured
      });

      // Then dispatch OTP to the identified email
      const otpRes = await api.sendOtp(identified.email, undefined, undefined, 'signup');
      setEmail(otpRes.email);
      setDispatchedOtp(otpRes.code || '');
      setOtpDeliveryMode(otpRes.emailSent ? 'smtp' : 'preview');
      setOtpBoxes(['', '', '', '', '', '']);
      setSignupStep(2);
      onShowToast(otpRes.message || `Verification code sent to ${otpRes.email}!`, otpRes.emailSent ? 'success' : 'info');
    } catch (err: any) {
      const msg = err?.message || 'Could not identify email address.';
      setEmailIdentifyError(msg);
      setEmailIdentifyErrorReason(err?.reason || null);
      onShowToast(msg, 'error');
    } finally {
      setLoading(false);
    }
  };

  // Resend OTP to already-identified email
  const handleResendOtp = async () => {
    const cleanEmail = (identifiedInfo?.email || email).trim().toLowerCase();
    if (!cleanEmail) return;
    setLoading(true);
    try {
      const otpRes = await api.sendOtp(cleanEmail, undefined, undefined, 'signup');
      setDispatchedOtp(otpRes.code || '');
      setOtpDeliveryMode(otpRes.emailSent ? 'smtp' : 'preview');
      setOtpBoxes(['', '', '', '', '', '']);
      onShowToast(`New OTP dispatched to ${cleanEmail}`, 'info');
    } catch (err: any) {
      onShowToast(err?.message || 'Failed to resend OTP', 'error');
    } finally {
      setLoading(false);
    }
  };

  // Step 2: Verify OTP
  const handleVerifyOtp = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const cleanEmail = (identifiedInfo?.email || email).trim().toLowerCase();
    const entered = otpBoxes.join('').trim();
    if (entered.length < 6) {
      onShowToast('Please enter the complete 6-digit OTP code', 'error');
      return;
    }

    setLoading(true);
    try {
      await api.verifyOtp(cleanEmail, entered);
      setVerifiedOtp(entered);
      setSignupStep(3);
      onShowToast('Email verified! Now set up your name, username & password.', 'success');
    } catch (err: any) {
      // Offline preview fallback match if server was unreachable
      if (dispatchedOtp && entered === dispatchedOtp) {
        setVerifiedOtp(entered);
        setSignupStep(3);
        onShowToast('Email verified! Now set up your profile & password.', 'success');
      } else {
        onShowToast(err?.message || 'Invalid OTP code. Please check your email and try again.', 'error');
      }
    } finally {
      setLoading(false);
    }
  };

  // Handle OTP Paste across all 6 boxes
  const handleOtpPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6);
    if (!pasted) return;
    e.preventDefault();
    const next = ['', '', '', '', '', ''];
    for (let i = 0; i < pasted.length; i++) next[i] = pasted[i];
    setOtpBoxes(next);
    const focusIdx = Math.min(5, pasted.length);
    document.getElementById(`otp-box-${focusIdx}`)?.focus();
  };

  // Step 3: Handle Photo upload from Gallery
  const handlePhotoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;

    if (file.size > 10 * 1024 * 1024) {
      onShowToast('File size should be under 10MB', 'error');
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      setProfilePhoto(reader.result as string);
      setHasCustomPhoto(true);
      onShowToast('Photo chosen from gallery!', 'success');
    };
    reader.readAsDataURL(file);
  };

  // Step 3: Complete Account Creation
  const handleCompleteRegistration = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanFullName = fullName.trim();
    const cleanUsername = username.trim().replace(/^@/, '').toLowerCase();
    const cleanEmail = (identifiedInfo?.email || email).trim().toLowerCase();

    if (!cleanFullName || !cleanUsername || !signupPass) {
      onShowToast('Please fill in Full Name, Username, and Password', 'error');
      return;
    }
    if (cleanUsername.length < 3) {
      onShowToast('Username must be at least 3 characters', 'error');
      return;
    }
    if (signupPass.length < 6) {
      onShowToast('Password must be at least 6 characters', 'error');
      return;
    }
    if (allowTwoStepChoice === 'yes' && signupTwoStepPass.trim().length < 4) {
      onShowToast('Please set a 2-Step Verification password (at least 4 characters) or tap Skip', 'error');
      return;
    }

    setLoading(true);
    try {
      const hashedPassword = await hashPassword(signupPass);
      const cleanTwoStep = allowTwoStepChoice === 'yes' ? signupTwoStepPass.trim() : '';
      const twoStepHash = cleanTwoStep ? await hashPassword(cleanTwoStep) : undefined;
      const chosenAvatar = hasCustomPhoto ? profilePhoto : DEFAULT_HUMAN_AVATAR;

      const res = await api.signup({
        fullName: cleanFullName,
        username: cleanUsername,
        email: cleanEmail,
        phone: phone.trim() || undefined,
        passwordHash: hashedPassword,
        plainPassword: signupPass,
        twoStepEnabled: allowTwoStepChoice === 'yes',
        twoStepPassword: cleanTwoStep || undefined,
        twoStepPasswordHash: twoStepHash,
        avatar: chosenAvatar,
        otp: verifiedOtp
      });

      onShowToast(`Account created! Welcome to NOVA, @${res.user.username}`, 'success');
      onAuthSuccess(res.user);
    } catch (err: any) {
      onShowToast(err.message || 'Registration failed', 'error');
    } finally {
      setLoading(false);
    }
  };

  // Auto fill OTP convenience (only in preview mode when SMTP is not configured)
  const handleAutoFillOtp = () => {
    if (!dispatchedOtp) return;
    const digits = dispatchedOtp.split('').slice(0, 6);
    setOtpBoxes(digits);
    onShowToast('Verification code auto-filled!', 'info');
  };

  // Handle Forgot Password (Step 1: Send OTP to entered Gmail -> Step 2: Verify OTP & Update Password)
  const handleSendForgotOtp = async () => {
    const clean = forgotEmail.trim().toLowerCase();
    if (!clean || !validateEmailAddress(clean)) {
      onShowToast('Please enter your registered Gmail address.', 'error');
      return;
    }
    setLoading(true);
    try {
      const otpRes = await api.sendOtp(clean, undefined, undefined, 'reset');
      setForgotOtpSent(true);
      setForgotPreviewCode(otpRes.code || '');
      onShowToast(otpRes.message || `OTP sent to ${clean}`, otpRes.emailSent ? 'success' : 'info');
    } catch (err: any) {
      onShowToast(err?.message || 'Could not send reset OTP to that Gmail.', 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!forgotOtpSent) {
      await handleSendForgotOtp();
      return;
    }
    if (!forgotEmail.trim() || !forgotOtp.trim() || !newPass) {
      onShowToast('Please enter Gmail, 6-digit OTP, and new password.', 'error');
      return;
    }
    if (newPass.length < 6) {
      onShowToast('New password must be at least 6 characters.', 'error');
      return;
    }
    setLoading(true);
    try {
      const hashedPassword = await hashPassword(newPass);
      await api.resetPassword(forgotEmail, hashedPassword, newPass, forgotOtp.trim());
      setShowForgotModal(false);
      setForgotEmail('');
      setForgotOtp('');
      setForgotOtpSent(false);
      setForgotPreviewCode('');
      setNewPass('');
      onShowToast('Password updated! You can now sign in.', 'success');
    } catch (err: any) {
      onShowToast(err.message || 'Failed to update password', 'error');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-40 bg-[#09090B] overflow-y-auto flex items-center justify-center p-4 sm:p-6 lg:p-10">
      <div className="w-full max-w-5xl my-auto grid grid-cols-1 lg:grid-cols-[1.05fr_minmax(0,440px)] gap-8 lg:gap-12 items-center">
        {/* Left Editorial Showcase (Desktop) */}
        <div className="hidden lg:flex flex-col space-y-8 pr-4 text-white">
          <div className="space-y-4">
            <div className="inline-flex items-center gap-3">
              <div className="w-12 h-12 rounded-2xl bg-[#141720] border border-zinc-800 overflow-hidden flex items-center justify-center">
                <img
                  src={resolveAppLogoUrl(typeof window !== 'undefined' ? window.location.protocol : '')}
                  onError={(e) => {
                    const img = e.currentTarget;
                    if (!img.dataset.fallbackTried) {
                      img.dataset.fallbackTried = '1';
                      img.src = NOVA_LOGO_FALLBACK_SVG;
                    }
                  }}
                  alt="NOVA"
                  className="w-full h-full object-cover"
                />
              </div>
              <div>
                <p className="text-xl font-bold font-display tracking-tight text-white">NOVA</p>
                <p className="text-xs text-zinc-400">Made by park.co.in</p>
              </div>
            </div>

            <h1 className="text-4xl font-extrabold font-display tracking-tight text-white leading-[1.15] max-w-md [text-wrap:balance]">
              Stories, Reels, Watch &amp; Private Messaging in One Fast App.
            </h1>
            <p className="text-sm text-zinc-400 max-w-md leading-relaxed">
              Share edited photos &amp; videos with privacy masks, watch at up to 4x speed, chat across devices with WhatsApp Bridge, and search the real web inside NOVA.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3.5 max-w-lg">
            <div className="p-4 rounded-2xl bg-[#111115] border border-zinc-800/90 space-y-2">
              <div className="w-9 h-9 rounded-xl bg-rose-500/12 text-rose-400 flex items-center justify-center text-sm">
                <i className="fa-solid fa-clapperboard"></i>
              </div>
              <h3 className="text-sm font-semibold text-white">Stories, Posts &amp; Reels</h3>
              <p className="text-xs text-zinc-400 leading-relaxed">
                Effects, crop, tilt, hide-portion privacy masks &amp; full songs.
              </p>
            </div>

            <div className="p-4 rounded-2xl bg-[#111115] border border-zinc-800/90 space-y-2">
              <div className="w-9 h-9 rounded-xl bg-emerald-500/12 text-emerald-400 flex items-center justify-center text-sm">
                <i className="fa-brands fa-whatsapp"></i>
              </div>
              <h3 className="text-sm font-semibold text-white">Encrypted Chat &amp; Calls</h3>
              <p className="text-xs text-zinc-400 leading-relaxed">
                Voice notes, stickers, HD calls, history control &amp; WhatsApp Bridge.
              </p>
            </div>

            <div className="p-4 rounded-2xl bg-[#111115] border border-zinc-800/90 space-y-2">
              <div className="w-9 h-9 rounded-xl bg-sky-500/12 text-sky-400 flex items-center justify-center text-sm">
                <i className="fa-brands fa-google"></i>
              </div>
              <h3 className="text-sm font-semibold text-white">Google-Grade Web &amp; AI</h3>
              <p className="text-xs text-zinc-400 leading-relaxed">
                Open real websites in-app plus instant AI apps, answers &amp; images.
              </p>
            </div>

            <div className="p-4 rounded-2xl bg-[#111115] border border-zinc-800/90 space-y-2">
              <div className="w-9 h-9 rounded-xl bg-red-500/12 text-red-400 flex items-center justify-center text-sm">
                <i className="fa-solid fa-play"></i>
              </div>
              <h3 className="text-sm font-semibold text-white">Watch Up to 4x Speed</h3>
              <p className="text-xs text-zinc-400 leading-relaxed">
                Short clips, trending videos, live location map &amp; zero-lag turbo speed.
              </p>
            </div>
          </div>
        </div>

        {/* Right Authentication Card */}
        <div className="relative w-full max-w-md mx-auto bg-[#111115] rounded-3xl border border-zinc-800/90 shadow-2xl p-6 sm:p-8 text-white">
          {/* Brand Header */}
          <div className="text-center mb-6">
            <div className="lg:hidden inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-[#141720] border border-zinc-800 overflow-hidden mb-2.5">
              <img
                src={resolveAppLogoUrl(typeof window !== 'undefined' ? window.location.protocol : '')}
                onError={(e) => {
                  const img = e.currentTarget;
                  if (!img.dataset.fallbackTried) {
                    img.dataset.fallbackTried = '1';
                    img.src = NOVA_LOGO_FALLBACK_SVG;
                  }
                }}
                alt="NOVA"
                className="w-full h-full object-cover"
              />
            </div>
            <h2 className="text-2xl font-bold font-display tracking-tight text-white">
              NOVA Universe
            </h2>
            <p className="text-xs text-zinc-400 mt-1">
              Powered by <span className="text-zinc-200 font-medium">park.co.in</span>
            </p>
          </div>

        {/* Toggle Mode: Sign In / Create Account / Request Access */}
        <div className="flex rounded-xl bg-zinc-900 p-1 mb-6 border border-zinc-800 gap-1">
          <button
            type="button"
            data-testid="auth-tab-login"
            onClick={() => {
              setMode('login');
              setSignupStep(1);
              setTwoStepPromptUser(null);
              setAdminGmailGate(null);
              setLoginTwoStepPass('');
              setEmailIdentifyError(null);
              setEmailIdentifyErrorReason(null);
            }}
            className={`flex-1 py-2 px-1 text-[11px] sm:text-xs font-bold rounded-lg transition-all cursor-pointer ${
              mode === 'login'
                ? 'bg-white text-zinc-950 shadow-sm'
                : 'text-zinc-400 hover:text-white'
            }`}
          >
            Sign In
          </button>
          <button
            type="button"
            data-testid="auth-tab-signup"
            onClick={() => {
              setMode('signup');
              setSignupStep(1);
              setTwoStepPromptUser(null);
              setAdminGmailGate(null);
              setLoginTwoStepPass('');
              setEmailIdentifyError(null);
              setEmailIdentifyErrorReason(null);
            }}
            className={`flex-1 py-2 px-1 text-[11px] sm:text-xs font-bold rounded-lg transition-all cursor-pointer ${
              mode === 'signup'
                ? 'bg-white text-zinc-950 shadow-sm'
                : 'text-zinc-400 hover:text-white'
            }`}
          >
            Create Account
          </button>
          <button
            type="button"
            data-testid="auth-tab-request"
            onClick={() => openRequestAccessSection()}
            className={`flex-1 py-2 px-1 text-[11px] sm:text-xs font-bold rounded-lg transition-all cursor-pointer ${
              mode === 'request_access'
                ? 'bg-amber-400 text-zinc-950 shadow-sm'
                : 'text-amber-300/90 hover:text-amber-200'
            }`}
          >
            Email Request
          </button>
        </div>

        {/* ================= MODE: SIGN IN ================= */}
        {mode === 'login' && (
          <form onSubmit={handleLogin} className="space-y-4">
            {!twoStepPromptUser && !adminGmailGate ? (
              <>
                <div>
                  <label className="block text-xs font-semibold text-gray-300 mb-1">
                    Gmail or Username
                  </label>
                  <div className="relative">
                    <span className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-purple-400">
                      <i className="fa-solid fa-user text-xs"></i>
                    </span>
                    <input
                      type="text"
                      value={loginId}
                      onChange={(e) => setLoginId(e.target.value)}
                      placeholder="Enter username or Gmail address"
                      className="w-full pl-9 pr-3 py-2.5 text-xs sm:text-sm rounded-xl bg-gray-900 border border-gray-800 text-white placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-purple-500 font-medium"
                      required
                    />
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-semibold text-gray-300">
                      Password
                    </label>
                    <button
                      type="button"
                      onClick={() => setShowForgotModal(true)}
                      className="text-[11px] text-purple-400 hover:text-purple-300"
                    >
                      Forgot password?
                    </button>
                  </div>
                  <div className="relative">
                    <span className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-purple-400">
                      <i className="fa-solid fa-lock text-xs"></i>
                    </span>
                    <input
                      type={showLoginPassword ? 'text' : 'password'}
                      value={loginPass}
                      onChange={(e) => setLoginPass(e.target.value)}
                      placeholder="Enter your password"
                      className="w-full pl-9 pr-10 py-2.5 text-xs sm:text-sm rounded-xl bg-gray-900 border border-gray-800 text-white placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-purple-500 font-medium"
                      required
                    />
                    <button
                      type="button"
                      aria-label={showLoginPassword ? 'Hide password' : 'Show password'}
                      onClick={() => setShowLoginPassword(!showLoginPassword)}
                      className="absolute inset-y-0 right-0 pr-3 flex items-center text-gray-400 hover:text-white transition-colors"
                    >
                      <i className={`fa-solid ${showLoginPassword ? 'fa-eye-slash' : 'fa-eye'} text-xs`}></i>
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-3 rounded-xl bg-[#0095F6] hover:bg-[#1877F2] text-white font-bold text-xs sm:text-sm shadow-sm transition-colors flex items-center justify-center gap-2 mt-2 cursor-pointer"
                >
                  {loading ? (
                    <>
                      <i className="fa-solid fa-spinner fa-spin"></i>
                      <span>Signing In...</span>
                    </>
                  ) : (
                    <span>Sign In to NOVA</span>
                  )}
                </button>
              </>
            ) : twoStepPromptUser ? (
              /* STEP 2 OF SIGN IN: TWO-STEP VERIFICATION PASSWORD */
              <div className="space-y-4">
                <div className="p-3.5 rounded-2xl bg-purple-500/10 border border-purple-500/30 text-xs space-y-1">
                  <p className="font-bold text-white flex items-center gap-2">
                    <i className="fa-solid fa-shield-halved text-purple-400"></i>
                    <span>2-Step Verification Required</span>
                  </p>
                  <p className="text-[11px] text-gray-300">
                    Signed in as <strong className="text-purple-300 font-mono">@{twoStepPromptUser.username}</strong>. Enter your 2-Step Verification password to unlock your account.
                  </p>
                </div>

                <div>
                  <label htmlFor="login-two-step-input" className="block text-xs font-semibold text-gray-300 mb-1">
                    2-Step Verification Password
                  </label>
                  <div className="relative">
                    <span className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-purple-400">
                      <i className="fa-solid fa-key text-xs"></i>
                    </span>
                    <input
                      id="login-two-step-input"
                      type={showLoginTwoStepPassword ? 'text' : 'password'}
                      value={loginTwoStepPass}
                      onChange={(e) => setLoginTwoStepPass(e.target.value)}
                      placeholder="Enter 2-Step Verification password"
                      className="w-full pl-9 pr-10 py-2.5 text-xs sm:text-sm rounded-xl bg-gray-900 border border-purple-500/40 text-white placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-purple-500 font-medium"
                      autoFocus
                      required
                    />
                    <button
                      type="button"
                      aria-label={showLoginTwoStepPassword ? 'Hide 2-step password' : 'Show 2-step password'}
                      onClick={() => setShowLoginTwoStepPassword(!showLoginTwoStepPassword)}
                      className="absolute inset-y-0 right-0 pr-3 flex items-center text-gray-400 hover:text-white transition-colors"
                    >
                      <i className={`fa-solid ${showLoginTwoStepPassword ? 'fa-eye-slash' : 'fa-eye'} text-xs`}></i>
                    </button>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setTwoStepPromptUser(null);
                      setLoginTwoStepPass('');
                    }}
                    className="flex-1 py-2.5 rounded-xl bg-gray-800 hover:bg-gray-700 text-gray-300 font-semibold text-xs transition-colors"
                  >
                    Back
                  </button>
                  <button
                    type="submit"
                    disabled={loading}
                    className="flex-[2] py-2.5 rounded-xl bg-gradient-to-r from-purple-600 via-indigo-600 to-pink-600 text-white font-bold text-xs sm:text-sm shadow-lg shadow-purple-600/30 hover:opacity-95 transition-all flex items-center justify-center gap-2"
                  >
                    {loading ? (
                      <>
                        <i className="fa-solid fa-spinner fa-spin"></i>
                        <span>Verifying 2-Step...</span>
                      </>
                    ) : (
                      <>
                        <i className="fa-solid fa-lock-open text-xs"></i>
                        <span>Verify & Continue</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            ) : (
              /* STEP 3 (TRIPLE) & STEP 4 (FOURTH) ADMIN MULTI-GMAIL OTP VERIFICATION */
              <div className="space-y-4">
                <div className={`p-3.5 rounded-2xl border text-xs space-y-1.5 ${
                  adminGmailGate?.step === 'fourth'
                    ? 'bg-rose-500/10 border-rose-500/30'
                    : 'bg-emerald-500/10 border-emerald-500/30'
                }`}>
                  <div className="flex items-center justify-between">
                    <p className="font-bold text-white flex items-center gap-2">
                      <i className={`fa-solid fa-shield-halved ${adminGmailGate?.step === 'fourth' ? 'text-rose-400' : 'text-emerald-400'}`}></i>
                      <span>
                        {adminGmailGate?.step === 'fourth'
                          ? 'Layer 4: Admin Fourth Verification'
                          : 'Layer 3: Admin Triple Verification'}
                      </span>
                    </p>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-zinc-900 text-zinc-200 border border-zinc-700 tabular-nums">
                      {adminGmailGate?.step === 'fourth' ? 'Step 4 / 4' : 'Step 3'}
                    </span>
                  </div>
                  <p className="text-[11px] text-zinc-300 leading-relaxed">
                    {adminGmailGate?.step === 'fourth'
                      ? `Enter your Admin Fourth Verification Another Gmail (${adminGmailGate.maskedEmail || 'backup Gmail'}) and tap Send OTP to verify.`
                      : `Enter your Admin Triple Verification Gmail (${adminGmailGate?.maskedEmail || 'security Gmail'}) and tap Send OTP to verify.`}
                  </p>
                </div>

                <div>
                  <label htmlFor="admin-gate-gmail-input" className="block text-xs font-semibold text-zinc-300 mb-1">
                    {adminGmailGate?.step === 'fourth'
                      ? 'Fourth Verification Another Gmail'
                      : 'Triple Verification Gmail'}
                  </label>
                  <div className="flex gap-2">
                    <input
                      id="admin-gate-gmail-input"
                      type="email"
                      value={adminLayerEmail}
                      onChange={(e) => {
                        setAdminLayerEmail(e.target.value);
                        setAdminLayerOtpSent(false);
                        setAdminLayerPreviewCode('');
                      }}
                      placeholder={adminGmailGate?.maskedEmail || 'Enter authorized Gmail address'}
                      className="flex-1 px-3 py-2.5 text-xs rounded-xl bg-zinc-900 border border-zinc-700 text-white placeholder-zinc-500 focus:outline-none focus:ring-2 focus:ring-emerald-500 font-mono"
                      autoFocus
                      required
                    />
                    <button
                      type="button"
                      disabled={sendingAdminLayerOtp}
                      onClick={handleSendAdminLayerOtp}
                      className="px-3.5 py-2.5 rounded-xl bg-white text-zinc-900 hover:bg-zinc-100 disabled:opacity-60 text-xs font-bold flex items-center gap-1.5 flex-shrink-0 cursor-pointer"
                    >
                      <i className={`fa-solid ${sendingAdminLayerOtp ? 'fa-spinner fa-spin' : 'fa-paper-plane'}`}></i>
                      <span>{sendingAdminLayerOtp ? 'Sending...' : adminLayerOtpSent ? 'Resend OTP' : 'Send OTP'}</span>
                    </button>
                  </div>
                </div>

                {adminLayerPreviewCode && (
                  <div className="p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-between text-xs">
                    <span className="text-emerald-200">Verification OTP Code:</span>
                    <button
                      type="button"
                      onClick={() => setAdminLayerOtp(adminLayerPreviewCode)}
                      className="font-mono font-black text-emerald-300 tracking-widest hover:text-white cursor-pointer tabular-nums"
                      title="Click to auto-fill OTP"
                    >
                      {adminLayerPreviewCode} (Auto-fill)
                    </button>
                  </div>
                )}

                <div>
                  <label htmlFor="admin-gate-otp-input" className="block text-xs font-semibold text-zinc-300 mb-1">
                    6-Digit Gmail OTP
                  </label>
                  <input
                    id="admin-gate-otp-input"
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={adminLayerOtp}
                    onChange={(e) => setAdminLayerOtp(e.target.value.replace(/\D/g, ''))}
                    placeholder="Enter 6-digit OTP"
                    className="w-full px-3.5 py-2.5 text-sm font-mono tracking-widest rounded-xl bg-zinc-900 border border-zinc-700 text-white placeholder-zinc-500 focus:outline-none focus:ring-2 focus:ring-emerald-500 tabular-nums"
                    required
                  />
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setAdminGmailGate(null);
                      setAdminLayerEmail('');
                      setAdminLayerOtp('');
                      setAdminLayerOtpSent(false);
                      setAdminLayerPreviewCode('');
                    }}
                    className="flex-1 py-2.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-300 font-semibold text-xs transition-colors cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={loading}
                    className="flex-[2] py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs sm:text-sm shadow-sm transition-all flex items-center justify-center gap-2 cursor-pointer"
                  >
                    {loading ? (
                      <>
                        <i className="fa-solid fa-spinner fa-spin"></i>
                        <span>Verifying OTP...</span>
                      </>
                    ) : (
                      <>
                        <i className="fa-solid fa-shield-halved text-xs"></i>
                        <span>
                          {adminGmailGate?.step === 'triple' && adminGmailGate.hasFourthLayer
                            ? 'Verify Layer 3 & Next'
                            : 'Verify & Open Admin ID'}
                        </span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            )}
          </form>
        )}

        {/* ================= MODE: SIGN UP ================= */}
        {mode === 'signup' && (
          <div className="space-y-4">
            {/* Step Progress Indicator */}
            <div className="flex items-center justify-between gap-2 px-1 text-[10px] font-bold uppercase tracking-wider">
              <div className={`flex items-center gap-1.5 ${signupStep === 1 ? 'text-purple-400' : 'text-emerald-400'}`}>
                <span className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] ${signupStep === 1 ? 'bg-purple-600 text-white' : 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/40'}`}>
                  {signupStep > 1 ? <i className="fa-solid fa-check text-[9px]"></i> : '1'}
                </span>
                <span>Email</span>
              </div>
              <div className="h-[1px] flex-1 bg-gray-800"></div>
              <div className={`flex items-center gap-1.5 ${signupStep === 2 ? 'text-purple-400' : signupStep > 2 ? 'text-emerald-400' : 'text-gray-500'}`}>
                <span className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] ${signupStep === 2 ? 'bg-purple-600 text-white' : signupStep > 2 ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/40' : 'bg-gray-800 text-gray-500'}`}>
                  {signupStep > 2 ? <i className="fa-solid fa-check text-[9px]"></i> : '2'}
                </span>
                <span>OTP</span>
              </div>
              <div className="h-[1px] flex-1 bg-gray-800"></div>
              <div className={`flex items-center gap-1.5 ${signupStep === 3 ? 'text-purple-400' : 'text-gray-500'}`}>
                <span className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] ${signupStep === 3 ? 'bg-purple-600 text-white' : 'bg-gray-800 text-gray-500'}`}>
                  3
                </span>
                <span>Account</span>
              </div>
            </div>

            {/* STEP 1: IDENTIFY EMAIL FIRST */}
            {signupStep === 1 && (
              <form onSubmit={handleIdentifyAndSendOtp} className="space-y-4">
                <div className="p-3.5 rounded-2xl bg-purple-500/10 border border-purple-500/20 text-xs text-gray-300 space-y-1.5">
                  <p className="font-bold text-white flex items-center gap-1.5">
                    <i className="fa-solid fa-graduation-cap text-purple-400"></i>
                    <span>@iitdh.ac.in Email Required for Direct Signup</span>
                  </p>
                  <p className="text-[11px] text-gray-400 leading-relaxed">
                    Anyone with an <strong className="text-purple-300 font-mono">@iitdh.ac.in</strong> email can create an account directly. Using Gmail or another email? Submit a request in the <strong className="text-amber-300">Email Request</strong> section first and wait for Admin approval.
                  </p>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label htmlFor="signup-email-input" className="text-xs font-semibold text-gray-300">
                      @iitdh.ac.in or Approved Email
                    </label>
                    <span className="text-[10px] text-purple-400 font-semibold">1 Email = 1 Account</span>
                  </div>
                  <div className="relative">
                    <span className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-purple-400">
                      <i className="fa-solid fa-envelope text-xs"></i>
                    </span>
                    <input
                      id="signup-email-input"
                      data-testid="signup-email-input"
                      type="email"
                      value={email}
                      onChange={(e) => {
                        setEmail(e.target.value);
                        if (emailIdentifyError) {
                          setEmailIdentifyError(null);
                          setEmailIdentifyErrorReason(null);
                        }
                      }}
                      placeholder="student@iitdh.ac.in"
                      className="w-full pl-9 pr-3 py-2.5 text-xs sm:text-sm rounded-xl bg-gray-900 border border-gray-800 text-white placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-purple-500 font-medium"
                      required
                      autoFocus
                    />
                  </div>
                  <div className="mt-2 flex items-center justify-between gap-2 text-[11px]">
                    <span className="text-zinc-400">Want to sign up with Gmail / another email?</span>
                    <button
                      type="button"
                      data-testid="goto-email-request-shortcut"
                      onClick={() => openRequestAccessSection(email)}
                      className="text-amber-300 hover:text-amber-200 font-bold underline cursor-pointer flex-shrink-0"
                    >
                      Request Admin Approval
                    </button>
                  </div>
                </div>

                {emailIdentifyError && (
                  <div
                    data-testid="signup-identify-error"
                    className="p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-xs text-red-300 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-start gap-2">
                        <i className="fa-solid fa-circle-exclamation text-red-400 mt-0.5"></i>
                        <span>{emailIdentifyError}</span>
                      </div>
                      {emailIdentifyError.toLowerCase().includes('already exists') && (
                        <button
                          type="button"
                          onClick={() => {
                            setLoginId(email.trim());
                            setMode('login');
                          }}
                          className="text-[11px] font-bold text-purple-300 underline flex-shrink-0 cursor-pointer"
                        >
                          Sign In
                        </button>
                      )}
                    </div>
                    {(emailIdentifyErrorReason === 'approval_required' || (email.trim() && !isIitdhEmail(email.trim()) && emailIdentifyError.toLowerCase().includes('approval'))) && (
                      <button
                        type="button"
                        data-testid="error-goto-request-btn"
                        onClick={() => openRequestAccessSection(email)}
                        className="w-full py-2 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 text-amber-200 font-bold text-[11px] flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <i className="fa-solid fa-paper-plane"></i>
                        <span>Send Approval Request for {email.trim()}</span>
                      </button>
                    )}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={loading}
                  data-testid="signup-identify-submit"
                  className="w-full py-3 rounded-xl bg-gradient-to-r from-purple-600 via-indigo-600 to-pink-600 text-white font-bold text-xs sm:text-sm shadow-lg shadow-purple-600/30 hover:opacity-95 transition-all flex items-center justify-center gap-2 cursor-pointer"
                >
                  {loading ? (
                    <>
                      <i className="fa-solid fa-spinner fa-spin"></i>
                      <span>Identifying Email & Sending OTP...</span>
                    </>
                  ) : (
                    <>
                      <span>Identify Email & Send OTP</span>
                      <i className="fa-solid fa-arrow-right text-xs"></i>
                    </>
                  )}
                </button>
              </form>
            )}

            {/* STEP 2: VERIFY OTP SENT TO IDENTIFIED EMAIL */}
            {signupStep === 2 && (
              <form onSubmit={handleVerifyOtp} className="space-y-4">
                <div className="text-center p-3.5 rounded-2xl bg-purple-500/10 border border-purple-500/20">
                  <i className="fa-solid fa-envelope-open-text text-2xl text-purple-400 mb-1.5 block"></i>
                  <p className="text-xs font-bold text-white">
                    {otpDeliveryMode === 'smtp' ? 'OTP Sent to Your Email Inbox' : 'Email Verified — Enter OTP'}
                  </p>
                  <p className="text-[11px] text-purple-300 font-mono mt-0.5">{email}</p>
                  {identifiedInfo?.provider && (
                    <span className="inline-flex items-center gap-1 mt-1.5 px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-[10px] font-semibold text-emerald-300">
                      <i className="fa-solid fa-shield-halved"></i>
                      <span>{identifiedInfo.provider} • Mail Server Verified</span>
                    </span>
                  )}
                </div>

                {/* OTP Boxes */}
                <div className="flex justify-between gap-1.5 sm:gap-2">
                  {otpBoxes.map((digit, index) => (
                    <input
                      key={index}
                      id={`otp-box-${index}`}
                      aria-label={`OTP digit ${index + 1}`}
                      type="text"
                      inputMode="numeric"
                      maxLength={1}
                      value={digit}
                      onPaste={handleOtpPaste}
                      onChange={(e) => {
                        const val = e.target.value.replace(/\D/g, '');
                        const copy = [...otpBoxes];
                        copy[index] = val;
                        setOtpBoxes(copy);
                        if (val && index < 5) {
                          document.getElementById(`otp-box-${index + 1}`)?.focus();
                        }
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Backspace' && !digit && index > 0) {
                          document.getElementById(`otp-box-${index - 1}`)?.focus();
                        }
                      }}
                      className="w-11 h-12 text-center text-lg font-bold rounded-xl bg-gray-900 border border-purple-500/40 text-purple-300 focus:outline-none focus:ring-2 focus:ring-purple-500 font-mono"
                    />
                  ))}
                </div>

                {otpDeliveryMode === 'smtp' ? (
                  <div className="p-3 rounded-2xl bg-emerald-950/30 border border-emerald-500/30 flex items-start gap-2.5 text-xs">
                    <i className="fa-solid fa-paper-plane text-emerald-400 text-sm mt-0.5"></i>
                    <div className="text-[11px] text-gray-300 leading-relaxed">
                      We dispatched a 6-digit verification code directly to <strong className="text-emerald-300 font-mono">{email}</strong>. Please check your Inbox or Spam folder.
                    </div>
                  </div>
                ) : (
                  dispatchedOtp && (
                    <div className="p-3 rounded-2xl bg-gradient-to-r from-purple-900/40 via-indigo-900/40 to-pink-900/40 border border-purple-500/40 flex items-center justify-between shadow-lg">
                      <div className="flex items-center gap-2">
                        <div className="w-8 h-8 rounded-xl bg-purple-600/30 text-purple-300 flex items-center justify-center text-xs">
                          <i className="fa-solid fa-key"></i>
                        </div>
                        <div>
                          <p className="text-[10px] text-gray-400 uppercase tracking-wider font-semibold">Preview Verification Code</p>
                          <p className="text-base font-extrabold font-mono text-purple-300 tracking-widest">{dispatchedOtp}</p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={handleAutoFillOtp}
                        className="px-3 py-1.5 rounded-xl bg-purple-600 hover:bg-purple-500 text-white font-bold text-xs shadow-md shadow-purple-600/40 flex items-center gap-1.5 transition-all active:scale-95"
                      >
                        <i className="fa-solid fa-wand-magic-sparkles text-[10px]"></i>
                        <span>Auto-fill</span>
                      </button>
                    </div>
                  )
                )}

                <div className="flex items-center justify-between text-[11px] text-gray-400 px-1">
                  <button
                    type="button"
                    onClick={() => setSignupStep(1)}
                    className="hover:text-white underline"
                  >
                    Change Email
                  </button>
                  <button
                    type="button"
                    disabled={loading}
                    onClick={handleResendOtp}
                    className="text-purple-400 hover:text-purple-300 font-semibold"
                  >
                    Resend OTP
                  </button>
                </div>

                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setSignupStep(1)}
                    className="flex-1 py-2.5 rounded-xl bg-gray-800 text-gray-300 font-semibold text-xs hover:bg-gray-700 transition-colors"
                  >
                    Back
                  </button>
                  <button
                    type="submit"
                    disabled={loading}
                    className="flex-[2] py-2.5 rounded-xl bg-gradient-to-r from-purple-600 to-indigo-600 text-white font-bold text-xs sm:text-sm shadow-md transition-all flex items-center justify-center gap-1.5"
                  >
                    {loading ? (
                      <>
                        <i className="fa-solid fa-spinner fa-spin text-xs"></i>
                        <span>Verifying...</span>
                      </>
                    ) : (
                      <>
                        <span>Verify OTP & Continue</span>
                        <i className="fa-solid fa-arrow-right text-xs"></i>
                      </>
                    )}
                  </button>
                </div>
              </form>
            )}

            {/* STEP 3: COMPLETE ACCOUNT DETAILS, PASSWORD (WITH EYE ICON) & OPTIONAL PHOTO */}
            {signupStep === 3 && (
              <form onSubmit={handleCompleteRegistration} className="space-y-3.5">
                <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs">
                  <div className="flex items-center gap-2 text-emerald-300 font-mono truncate">
                    <i className="fa-solid fa-circle-check text-emerald-400"></i>
                    <span className="truncate">{email}</span>
                  </div>
                  <span className="text-[10px] font-bold uppercase text-emerald-400 flex-shrink-0">Verified</span>
                </div>

                {/* Compact Profile Photo Picker */}
                <div className="flex items-center gap-3 p-2.5 rounded-2xl bg-gray-900/70 border border-gray-800">
                  <div className="w-14 h-14 rounded-full overflow-hidden bg-gray-800 ring-2 ring-purple-500/40 flex-shrink-0">
                    <img src={profilePhoto} alt="Profile Avatar Preview" className="w-full h-full object-cover" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-semibold text-white">Profile Photo (Optional)</p>
                    <div className="flex items-center gap-2 mt-1">
                      <label className="px-2.5 py-1 rounded-lg bg-purple-600/20 hover:bg-purple-600/30 text-purple-300 border border-purple-500/30 text-[11px] font-semibold cursor-pointer">
                        <span>Choose Photo</span>
                        <input type="file" accept="image/*" onChange={handlePhotoUpload} className="hidden" />
                      </label>
                      {hasCustomPhoto && (
                        <button
                          type="button"
                          onClick={() => {
                            setProfilePhoto(DEFAULT_HUMAN_AVATAR);
                            setHasCustomPhoto(false);
                          }}
                          className="text-[11px] text-gray-400 hover:text-red-400"
                        >
                          Reset
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                <div>
                  <label htmlFor="signup-fullname-input" className="block text-xs font-semibold text-gray-300 mb-1">
                    Full Name
                  </label>
                  <input
                    id="signup-fullname-input"
                    type="text"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Enter full name"
                    className="w-full px-3 py-2 text-xs sm:text-sm rounded-xl bg-gray-900 border border-gray-800 text-white placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-purple-500"
                    required
                  />
                </div>

                <div>
                  <label htmlFor="signup-username-input" className="block text-xs font-semibold text-gray-300 mb-1">
                    Username
                  </label>
                  <input
                    id="signup-username-input"
                    type="text"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="Choose unique username"
                    className="w-full px-3 py-2 text-xs sm:text-sm rounded-xl bg-gray-900 border border-gray-800 text-white placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-purple-500 font-mono"
                    required
                  />
                </div>

                <div>
                  <label htmlFor="signup-password-input" className="block text-xs font-semibold text-gray-300 mb-1">
                    Password
                  </label>
                  <div className="relative">
                    <span className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-purple-400">
                      <i className="fa-solid fa-lock text-xs"></i>
                    </span>
                    <input
                      id="signup-password-input"
                      type={showSignupPassword ? 'text' : 'password'}
                      value={signupPass}
                      onChange={(e) => setSignupPass(e.target.value)}
                      placeholder="Create password (min 6 chars)"
                      className="w-full pl-9 pr-10 py-2 text-xs sm:text-sm rounded-xl bg-gray-900 border border-gray-800 text-white placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-purple-500"
                      required
                    />
                    <button
                      type="button"
                      aria-label={showSignupPassword ? 'Hide password' : 'Show password'}
                      onClick={() => setShowSignupPassword(!showSignupPassword)}
                      className="absolute inset-y-0 right-0 pr-3 flex items-center text-gray-400 hover:text-white transition-colors"
                    >
                      <i className={`fa-solid ${showSignupPassword ? 'fa-eye-slash' : 'fa-eye'} text-xs`}></i>
                    </button>
                  </div>
                </div>

                {/* Ask User During Create Account: Allow 2-Step Verification (Yes or Skip) */}
                <div className="p-3 rounded-2xl bg-purple-950/30 border border-purple-500/30 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-xs font-bold text-white flex items-center gap-1.5">
                        <i className="fa-solid fa-shield-halved text-purple-400"></i>
                        <span>Do you want to allow 2-Step Verification?</span>
                      </p>
                      <p className="text-[10px] text-gray-400 mt-0.5">
                        Extra password protection asked on every login.
                      </p>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setAllowTwoStepChoice('yes')}
                      className={`py-2 px-3 rounded-xl text-xs font-bold border transition-all flex items-center justify-center gap-1.5 ${
                        allowTwoStepChoice === 'yes'
                          ? 'bg-purple-600 border-purple-400 text-white shadow-md'
                          : 'bg-gray-900 border-gray-800 text-gray-300 hover:bg-gray-800'
                      }`}
                    >
                      <i className="fa-solid fa-check-double text-[10px]"></i>
                      <span>Yes, Allow</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAllowTwoStepChoice('skip');
                        setSignupTwoStepPass('');
                      }}
                      className={`py-2 px-3 rounded-xl text-xs font-bold border transition-all flex items-center justify-center gap-1.5 ${
                        allowTwoStepChoice === 'skip'
                          ? 'bg-gray-700 border-gray-500 text-white'
                          : 'bg-gray-900 border-gray-800 text-gray-400 hover:bg-gray-800'
                      }`}
                    >
                      <i className="fa-solid fa-forward text-[10px]"></i>
                      <span>Skip</span>
                    </button>
                  </div>

                  {allowTwoStepChoice === 'yes' && (
                    <div>
                      <label htmlFor="signup-two-step-input" className="block text-[11px] font-semibold text-purple-300 mb-1">
                        2-Step Verification Password
                      </label>
                      <div className="relative">
                        <span className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-purple-400">
                          <i className="fa-solid fa-key text-xs"></i>
                        </span>
                        <input
                          id="signup-two-step-input"
                          type={showSignupTwoStepPassword ? 'text' : 'password'}
                          value={signupTwoStepPass}
                          onChange={(e) => setSignupTwoStepPass(e.target.value)}
                          placeholder="Create 2-step password (min 4 chars)"
                          className="w-full pl-9 pr-10 py-2 text-xs rounded-xl bg-gray-900 border border-purple-500/40 text-white placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-purple-500"
                          required
                        />
                        <button
                          type="button"
                          aria-label={showSignupTwoStepPassword ? 'Hide 2-step password' : 'Show 2-step password'}
                          onClick={() => setShowSignupTwoStepPassword(!showSignupTwoStepPassword)}
                          className="absolute inset-y-0 right-0 pr-3 flex items-center text-gray-400 hover:text-white transition-colors"
                        >
                          <i className={`fa-solid ${showSignupTwoStepPassword ? 'fa-eye-slash' : 'fa-eye'} text-xs`}></i>
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-3 rounded-xl bg-gradient-to-r from-purple-600 via-indigo-600 to-pink-600 text-white font-bold text-xs sm:text-sm shadow-lg shadow-purple-600/30 hover:opacity-95 transition-all flex items-center justify-center gap-2 pt-3"
                >
                  {loading ? (
                    <>
                      <i className="fa-solid fa-spinner fa-spin"></i>
                      <span>Creating Account...</span>
                    </>
                  ) : (
                    <>
                      <span>Create Account</span>
                      <i className="fa-solid fa-check text-xs"></i>
                    </>
                  )}
                </button>
              </form>
            )}
          </div>
        )}

        {/* ================= MODE: REQUEST OTHER EMAIL ACCESS ================= */}
        {mode === 'request_access' && (
          <div className="space-y-4" data-testid="email-request-panel">
            <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-xs text-zinc-200 space-y-1.5">
              <p className="font-bold text-white flex items-center gap-2">
                <i className="fa-solid fa-user-check text-amber-400"></i>
                <span>Request Account Creation with Other Email / Gmail</span>
              </p>
              <p className="text-[11px] text-zinc-300 leading-relaxed">
                Non-<span className="font-mono text-amber-300">@iitdh.ac.in</span> emails require Administrator permission. Send your email below — once Admin approves (<strong>OK</strong>), you can create your account immediately.
              </p>
            </div>

            <form onSubmit={handleSubmitEmailRequest} className="space-y-3.5">
              <div>
                <label htmlFor="request-fullname-input" className="block text-xs font-semibold text-gray-300 mb-1">
                  Your Full Name
                </label>
                <input
                  id="request-fullname-input"
                  data-testid="request-fullname-input"
                  type="text"
                  value={requestFullName}
                  onChange={(e) => setRequestFullName(e.target.value)}
                  placeholder="Enter your full name"
                  className="w-full px-3 py-2.5 text-xs sm:text-sm rounded-xl bg-gray-900 border border-gray-800 text-white placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-amber-500"
                  required
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label htmlFor="request-email-input" className="text-xs font-semibold text-gray-300">
                    Gmail or Other Email Address
                  </label>
                  <button
                    type="button"
                    data-testid="check-email-status-btn"
                    disabled={checkingRequestStatus}
                    onClick={handleCheckEmailRequestStatus}
                    className="text-[11px] text-amber-300 hover:text-amber-200 font-bold underline cursor-pointer"
                  >
                    {checkingRequestStatus ? 'Checking...' : 'Check Approval Status'}
                  </button>
                </div>
                <input
                  id="request-email-input"
                  data-testid="request-email-input"
                  type="email"
                  value={requestEmail}
                  onChange={(e) => {
                    setRequestEmail(e.target.value);
                    if (requestStatusInfo) setRequestStatusInfo(null);
                  }}
                  placeholder="yourname@gmail.com"
                  className="w-full px-3 py-2.5 text-xs sm:text-sm rounded-xl bg-gray-900 border border-gray-800 text-white placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-amber-500"
                  required
                />
              </div>

              <div>
                <label htmlFor="request-reason-input" className="block text-xs font-semibold text-gray-300 mb-1">
                  Reason / Note for Admin (Optional)
                </label>
                <textarea
                  id="request-reason-input"
                  data-testid="request-reason-input"
                  rows={2}
                  value={requestReason}
                  onChange={(e) => setRequestReason(e.target.value)}
                  placeholder="e.g. Alumni, external collaborator, or using personal Gmail"
                  className="w-full px-3 py-2 text-xs rounded-xl bg-gray-900 border border-gray-800 text-white placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-amber-500 resize-none"
                />
              </div>

              <button
                type="submit"
                disabled={submittingRequest}
                data-testid="submit-email-request-btn"
                className="w-full py-3 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 font-bold text-xs sm:text-sm shadow-sm transition-all flex items-center justify-center gap-2 cursor-pointer"
              >
                {submittingRequest ? (
                  <>
                    <i className="fa-solid fa-spinner fa-spin"></i>
                    <span>Sending Request to Admin...</span>
                  </>
                ) : (
                  <>
                    <i className="fa-solid fa-paper-plane"></i>
                    <span>Send Signup Request to Admin</span>
                  </>
                )}
              </button>
            </form>

            {requestStatusInfo && (
              <div
                data-testid="email-request-status-box"
                className={`p-3.5 rounded-2xl border text-xs space-y-2.5 ${
                  requestStatusInfo.status === 'approved' || requestStatusInfo.status === 'direct_iitdh'
                    ? 'bg-emerald-500/12 border-emerald-500/40 text-emerald-200'
                    : requestStatusInfo.status === 'rejected'
                    ? 'bg-red-500/12 border-red-500/40 text-red-200'
                    : 'bg-amber-500/10 border-amber-500/30 text-amber-200'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[11px] font-bold truncate">{requestStatusInfo.email}</span>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase bg-black/30">
                    {requestStatusInfo.status === 'approved'
                      ? 'Approved'
                      : requestStatusInfo.status === 'rejected'
                      ? 'Declined'
                      : requestStatusInfo.status === 'direct_iitdh'
                      ? 'Direct IITDH'
                      : requestStatusInfo.status === 'already_registered'
                      ? 'Registered'
                      : requestStatusInfo.status === 'none'
                      ? 'Not Requested'
                      : 'Pending Admin'}
                  </span>
                </div>
                <p className="text-[11px] leading-relaxed">{requestStatusInfo.message}</p>
                {requestStatusInfo.adminNote && (
                  <p className="text-[11px] text-zinc-300">
                    Admin note: <strong>{requestStatusInfo.adminNote}</strong>
                  </p>
                )}

                {(requestStatusInfo.status === 'approved' || requestStatusInfo.status === 'direct_iitdh') && (
                  <button
                    type="button"
                    data-testid="proceed-approved-signup-btn"
                    onClick={() => {
                      setEmail(requestStatusInfo.email);
                      setMode('signup');
                      setSignupStep(1);
                      setEmailIdentifyError(null);
                      setEmailIdentifyErrorReason(null);
                    }}
                    className="w-full py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-bold text-xs flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <span>Continue to Create Account</span>
                    <i className="fa-solid fa-arrow-right"></i>
                  </button>
                )}

                {requestStatusInfo.status === 'already_registered' && (
                  <button
                    type="button"
                    onClick={() => {
                      setLoginId(requestStatusInfo.email);
                      setMode('login');
                    }}
                    className="w-full py-2 rounded-xl bg-white/15 hover:bg-white/25 text-white font-bold text-xs cursor-pointer"
                  >
                    Go to Sign In
                  </button>
                )}
              </div>
            )}
          </div>
        )}
        </div>
      </div>

      {/* Forgot Password Modal (OTP Verified) */}
      {showForgotModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80">
          <div className="relative w-full max-w-sm bg-[#111115] rounded-3xl border border-zinc-800 p-6 shadow-2xl space-y-4 text-white">
            <h3 className="text-base font-bold text-white">Reset Password via Gmail OTP</h3>
            <p className="text-xs text-zinc-400">
              Enter your registered Gmail. We will send a 6-digit OTP to your Gmail before setting a new password.
            </p>
            <form onSubmit={handleResetPassword} className="space-y-3">
              <div className="flex gap-2">
                <input
                  type="email"
                  value={forgotEmail}
                  onChange={(e) => {
                    setForgotEmail(e.target.value);
                    setForgotOtpSent(false);
                    setForgotPreviewCode('');
                  }}
                  placeholder="Registered Gmail address"
                  className="flex-1 px-3 py-2 text-xs rounded-xl bg-gray-900 border border-gray-800 text-white placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-purple-500"
                  required
                />
                {forgotOtpSent && (
                  <button
                    type="button"
                    disabled={loading}
                    onClick={handleSendForgotOtp}
                    className="px-3 py-2 rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold flex-shrink-0 cursor-pointer"
                  >
                    Resend
                  </button>
                )}
              </div>

              {forgotPreviewCode && (
                <div className="p-2 rounded-xl bg-purple-900/40 border border-purple-500/30 flex items-center justify-between text-xs">
                  <span className="text-purple-200">Reset OTP:</span>
                  <button
                    type="button"
                    onClick={() => setForgotOtp(forgotPreviewCode)}
                    className="font-mono font-bold text-purple-300 underline cursor-pointer"
                  >
                    {forgotPreviewCode} (Auto-fill)
                  </button>
                </div>
              )}

              {forgotOtpSent && (
                <>
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={forgotOtp}
                    onChange={(e) => setForgotOtp(e.target.value.replace(/\D/g, ''))}
                    placeholder="Enter 6-digit OTP sent to Gmail"
                    className="w-full px-3 py-2 text-xs font-mono tracking-widest rounded-xl bg-gray-900 border border-purple-500/40 text-purple-200 placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-purple-500"
                    required
                  />
                  <div className="relative">
                    <input
                      type={showForgotPassword ? 'text' : 'password'}
                      value={newPass}
                      onChange={(e) => setNewPass(e.target.value)}
                      placeholder="Enter new password (min 6 chars)"
                      className="w-full pl-3 pr-10 py-2 text-xs rounded-xl bg-gray-900 border border-gray-800 text-white placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-purple-500"
                      required
                    />
                    <button
                      type="button"
                      aria-label={showForgotPassword ? 'Hide password' : 'Show password'}
                      onClick={() => setShowForgotPassword(!showForgotPassword)}
                      className="absolute inset-y-0 right-0 pr-3 flex items-center text-gray-400 hover:text-white transition-colors"
                    >
                      <i className={`fa-solid ${showForgotPassword ? 'fa-eye-slash' : 'fa-eye'} text-xs`}></i>
                    </button>
                  </div>
                </>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowForgotModal(false);
                    setForgotOtpSent(false);
                    setForgotOtp('');
                    setForgotPreviewCode('');
                  }}
                  className="px-3 py-1.5 text-xs text-gray-400 hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={loading}
                  className="px-4 py-2 rounded-xl bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold"
                >
                  {forgotOtpSent ? 'Update Password' : 'Send OTP'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
