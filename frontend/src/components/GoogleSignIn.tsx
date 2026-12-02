import { useEffect, useRef, useState } from "react";

interface GoogleSignInProps {
  clientId: string;
  onCredential: (credential: string) => Promise<void>;
}

export function GoogleSignIn({ clientId, onCredential }: GoogleSignInProps) {
  const buttonRef = useRef<HTMLDivElement>(null);
  const callbackRef = useRef(onCredential);
  const [error, setError] = useState("");

  useEffect(() => {
    callbackRef.current = onCredential;
  }, [onCredential]);

  useEffect(() => {
    let cancelled = false;
    const script = document.createElement("script");
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    script.onload = () => {
      if (cancelled || !window.google?.accounts?.id || !buttonRef.current) return;
      window.google.accounts.id.initialize({
        client_id: clientId,
        callback: (response) => {
          if (!response.credential) return;
          setError("");
          void callbackRef.current(response.credential).catch((reason: unknown) => {
            setError(reason instanceof Error ? reason.message : "Não foi possível entrar com Google.");
          });
        },
      });
      window.google.accounts.id.renderButton(buttonRef.current, {
        theme: "outline",
        size: "large",
        shape: "rectangular",
        text: "continue_with",
        width: 280,
      });
    };
    script.onerror = () => setError("Não foi possível carregar o login do Google. Verifique sua conexão.");
    document.head.appendChild(script);
    return () => {
      cancelled = true;
      script.remove();
    };
  }, [clientId]);

  return (
    <>
      <div ref={buttonRef} className="google-signin-button" />
      {error && <p className="auth-error" role="alert">{error}</p>}
    </>
  );
}
