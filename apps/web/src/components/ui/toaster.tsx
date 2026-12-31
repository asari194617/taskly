"use client"

import * as React from "react"
import { useFocusScopeBranch } from "@radix-ui/react-focus-scope"
import { useToast } from "@/hooks/use-toast"
import { useLang } from "@/react/LanguageProvider"
import {
  Toast,
  ToastClose,
  ToastDescription,
  ToastProvider,
  ToastTitle,
  ToastViewport,
} from "@/components/ui/toast"

const ActiveViewport = React.createContext<HTMLOListElement | null>(null)

// Allow Radix's F8 shortcut to reach an open toast without unlocking the rest of the page.
export function ToastFocusBranch() {
  useFocusScopeBranch(React.useContext(ActiveViewport))
  return null
}

export function Toaster({ children }: { children: React.ReactNode }) {
  const { toasts } = useToast()
  const { lang, dict } = useLang()
  const [viewport, setViewport] = React.useState<HTMLOListElement | null>(null)
  const previousFocus = React.useRef<HTMLElement | null>(null)
  const open = toasts.some((toast) => toast.open)

  React.useLayoutEffect(() => {
    if (!open && viewport?.contains(document.activeElement)) {
      previousFocus.current?.focus()
      previousFocus.current = null
    }
  }, [open, viewport])

  return (
    <ToastProvider label={dict.toast.region}>
      <ActiveViewport.Provider value={open ? viewport : null}>
        {children}
      </ActiveViewport.Provider>
      {toasts.map(function ({ id, title, description, action, ...props }) {
        return (
          <Toast key={id} {...props}>
            <div className="grid gap-1">
              {title && <ToastTitle>{title}</ToastTitle>}
              {description && (
                <ToastDescription>{description}</ToastDescription>
              )}
            </div>
            {action}
            <ToastClose lang={lang} aria-label={dict.toast.close} />
          </Toast>
        )
      })}
      <ToastViewport
        ref={setViewport}
        label={open ? `${dict.toast.region} ({hotkey})` : dict.toast.region}
        hotkey={open ? undefined : []}
        onFocusCapture={({ currentTarget, relatedTarget }) => {
          if (!currentTarget.contains(relatedTarget)) {
            previousFocus.current = relatedTarget instanceof HTMLElement ? relatedTarget : null
          }
        }}
      />
    </ToastProvider>
  )
}
