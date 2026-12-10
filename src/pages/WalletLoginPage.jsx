import WalletLogin from '@/components/auth/WalletLogin';

export default function WalletLoginPage() {
  return (
    <main className="min-h-screen bg-gradient-to-br from-slate-900 via-purple-950 to-slate-900 flex items-center justify-center p-4">
      <div className="w-full max-w-md space-y-6">
        <div className="text-center">
          <img src="/duc-token.png" alt="openTILL" className="h-16 mx-auto mb-4" />
          <h1 className="text-3xl font-bold text-white">openTILL</h1>
          <p className="mt-2 text-purple-200">Sign in with your wallet</p>
        </div>
        <WalletLogin />
        <a href="/Signup" className="block text-center text-sm text-emerald-300">New to openTILL? Create an account</a>
      </div>
    </main>
  );
}
