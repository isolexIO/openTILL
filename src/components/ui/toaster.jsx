import { useToast } from "@/components/ui/use-toast";
import {
  Toast,
  ToastClose,
  ToastDescription,
  ToastProvider,
  ToastTitle,
} from "@/components/ui/toast";

export function Toaster() {
  const { toasts, dismiss } = useToast();
  // The store retains dismissed notices for cleanup. Never leave their hit
  // targets (or an empty fixed container) covering the app's navigation.
  const visible = toasts.filter(toast => toast.open !== false);
  if (!visible.length) return null;

  return (
    <ToastProvider>
      {visible.map(function ({ id, title, description, action, ...props }) {
        return (
          <Toast key={id} {...props}>
            <div className="grid gap-1">
              {title && <ToastTitle>{title}</ToastTitle>}
              {description && (
                <ToastDescription>{description}</ToastDescription>
              )}
            </div>
            {action}
            <ToastClose onClick={() => dismiss(id)} />
          </Toast>
        );
      })}
    </ToastProvider>
  );
}
