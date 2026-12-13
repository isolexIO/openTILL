import { useState, useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { openTILL } from '@/api/openTILLClient';
import { useAuth } from '@/lib/AuthContext';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog,
  DialogTrigger,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { MessageSquare, Star, Loader2, CheckCircle2 } from 'lucide-react';

const CATEGORIES = [
  { value: 'bug', label: 'Bug Report' },
  { value: 'feature_request', label: 'Feature Request' },
  { value: 'compliment', label: 'Compliment' },
  { value: 'complaint', label: 'Complaint' },
  { value: 'question', label: 'Question' },
  { value: 'other', label: 'Other' },
];

export default function FeedbackButton({ className = '' }) {
  const location = useLocation();
  const { user, isLoadingAuth } = useAuth();
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState('other');
  const [rating, setRating] = useState(0);
  const [hoverRating, setHoverRating] = useState(0);
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState('');
  const merchantId = user?.merchant_id || user?.merchantId;
  const canSubmit = user && !user.is_impersonating && !user.demo_session && !user.is_demo && (
    ['admin', 'super_admin', 'root_admin'].includes(user.role) ||
    (merchantId && ['merchant_owner', 'merchant_admin', 'merchant_manager'].includes(user.role))
  );

  const resetForm = () => {
    setCategory('other');
    setRating(0);
    setHoverRating(0);
    setMessage('');
    setSubmitted(false);
    setError('');
  };

  useEffect(() => {
    if (!submitted) return;
    const timer = setTimeout(() => { setOpen(false); resetForm(); }, 1500);
    return () => clearTimeout(timer);
  }, [submitted]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!message.trim() || submitting || !canSubmit) return;
    setSubmitting(true);
    setError('');
    try {
      await openTILL.entities.Feedback.create({
        ...(merchantId ? { merchant_id: merchantId } : {}),
        page: location.pathname,
        category,
        rating: rating || undefined,
        message: message.trim(),
        user_email: user.email,
        user_name: user.full_name,
        user_id: user.id,
        user_agent: navigator.userAgent,
        status: 'new',
      });
      setSubmitted(true);
    } catch {
      setError('Could not submit feedback. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  if (isLoadingAuth || location.pathname.toLowerCase().includes('superadmin')) return null;
  // Stay in the document flow. A viewport-fixed trigger covers the Home tab
  // and can intercept checkout or setup controls on short screens.
  const triggerClass = `inline-flex min-h-11 items-center justify-center gap-2 rounded-md px-3 text-sm font-medium hover:underline focus-visible:outline focus-visible:outline-offset-2 ${className}`;
  const label = <><MessageSquare className="h-4 w-4 shrink-0" aria-hidden="true" />Feedback</>;
  if (!canSubmit) {
    return <a className={triggerClass} href="mailto:support@openTILL.io?subject=openTILL%20feedback" aria-label="Email feedback">{label}</a>;
  }

  return (
      <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) resetForm(); }}>
        <DialogTrigger asChild>
          <button type="button" className={triggerClass} aria-label="Leave feedback">{label}</button>
        </DialogTrigger>
        <DialogContent
          className="max-w-md gap-3 overflow-y-auto overscroll-contain rounded-xl p-4 sm:p-6"
          style={{
            width: 'calc(100% - 2 * max(12px, env(safe-area-inset-left, 0px), env(safe-area-inset-right, 0px)))',
            maxHeight: 'calc(100dvh - 2 * max(12px, env(safe-area-inset-top, 0px), env(safe-area-inset-bottom, 0px)))',
          }}
        >
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 pr-6 text-left">
              <MessageSquare className="w-5 h-5 text-blue-600" />
              Share Your Feedback
            </DialogTitle>
            <DialogDescription>
              Tell us about your experience on this page. We read every submission.
            </DialogDescription>
          </DialogHeader>

          {submitted ? (
            <div className="flex flex-col items-center justify-center py-8 text-center">
              <CheckCircle2 className="w-12 h-12 text-green-500 mb-3" />
              <p className="text-lg font-semibold text-gray-900">Thank you!</p>
              <p className="text-sm text-gray-500">Your feedback has been recorded.</p>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-2">
                <Label>Category</Label>
                <div className="grid grid-cols-2 gap-2">
                  {CATEGORIES.map((c) => (
                    <button
                      key={c.value}
                      type="button"
                      onClick={() => setCategory(c.value)}
                      className={`px-3 py-2 rounded-md text-xs font-medium border transition-colors ${
                        category === c.value
                          ? 'bg-blue-50 border-blue-300 text-blue-700'
                          : 'bg-white border-gray-200 text-gray-600 hover:bg-gray-50'
                      }`}
                    >
                      {c.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                <Label>Rating (optional)</Label>
                <div className="flex items-center gap-1">
                  {[1, 2, 3, 4, 5].map((n) => (
                    <button
                      key={n}
                      type="button"
                      onMouseEnter={() => setHoverRating(n)}
                      onMouseLeave={() => setHoverRating(0)}
                      onClick={() => setRating(n)}
                      className="p-1"
                      aria-label={`${n} stars`}
                    >
                      <Star
                        className={`w-6 h-6 transition-colors ${
                          (hoverRating || rating) >= n
                            ? 'fill-amber-400 text-amber-400'
                            : 'text-gray-300'
                        }`}
                      />
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="feedback-message">Message *</Label>
                <Textarea
                  id="feedback-message"
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder="What's on your mind?"
                  rows={4}
                  required
                  disabled={submitting}
                />
              </div>

              {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
              <DialogFooter className="gap-2 sm:gap-0">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => { setOpen(false); resetForm(); }}
                  disabled={submitting}
                >
                  Cancel
                </Button>
                <Button type="submit" disabled={submitting || !message.trim()}>
                  {submitting ? (
                    <>
                      <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                      Submitting...
                    </>
                  ) : (
                    'Submit Feedback'
                  )}
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
  );
}
