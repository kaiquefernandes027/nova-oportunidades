import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import { clsx, type ClassValue } from 'clsx';
import { AlertCircle, ArrowLeft, ArrowRight, CheckCircle2, ChevronLeft, ChevronRight, Clock3, ImageIcon, Info, LoaderCircle, PackageSearch, Search } from 'lucide-react';
import { cloneElement, isValidElement, type ButtonHTMLAttributes, type FormEvent, type HTMLAttributes, type ReactNode, useId } from 'react';
import { Link } from 'react-router-dom';
import { twMerge } from 'tailwind-merge';
import { errorMessage } from './api';

export const cn = (...values: ClassValue[]) => twMerge(clsx(values));
const buttonVariants = cva('button', {
  variants: { variant: { solid: 'button-solid', outline: 'button-outline', ghost: 'button-ghost', warm: 'button-warm', danger: 'button-danger' },
    size: { normal: '', small: 'button-small', icon: 'button-icon' } },
  defaultVariants: { variant: 'solid', size: 'normal' },
});
type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & VariantProps<typeof buttonVariants> & { asChild?: boolean };
export function Button({ variant, size, className, asChild, type = 'button', ...props }: ButtonProps) {
  const Component = asChild ? Slot : 'button';
  return <Component {...(asChild ? {} : { type })} className={cn(buttonVariants({ variant, size }), className)} {...props} />;
}

export function PageTitle({ title, description, eyebrow, action }: { title: string; description?: string; eyebrow?: string; action?: ReactNode }) {
  return <header className="page-title">
    <div>{eyebrow && <div className="overline">{eyebrow}</div>}<h1>{title}</h1>{description && <p>{description}</p>}</div>
    {action}
  </header>;
}

export function BackLink({ to, children }: { to: string; children: ReactNode }) {
  return <Link className="back-link" to={to}><ArrowLeft size={17} aria-hidden="true" /> {children}</Link>;
}

export function Field({ label, children, error, help }: { label: string; children: ReactNode; error?: string; help?: string }) {
  const id = useId();
  if (!isValidElement<HTMLAttributes<HTMLElement>>(children)) return <div className="field"><span>{label}</span>{children}</div>;
  const inputId = children.props.id ?? id;
  const description = [children.props['aria-describedby'], help ? `${id}-help` : '', error ? `${id}-error` : ''].filter(Boolean).join(' ');
  return <div className="field"><label htmlFor={inputId}>{label}</label>
    {cloneElement(children, { id: inputId, 'aria-describedby': description || undefined, 'aria-invalid': error ? true : undefined })}
    {help && <small id={`${id}-help`}>{help}</small>}
    {error && <span id={`${id}-error`} className="field-error" role="alert">{error}</span>}
  </div>;
}

export function Notice({ children, kind = 'info' }: { children: ReactNode; kind?: 'error' | 'info' | 'success' | 'warning' }) {
  const Icon = kind === 'error' ? AlertCircle : kind === 'success' ? CheckCircle2 : kind === 'warning' ? Clock3 : Info;
  return <div role={kind === 'error' ? 'alert' : 'status'} className={`notice notice-${kind}`}>
    <Icon size={18} aria-hidden="true" /><div>{children}</div>
  </div>;
}

export function ErrorNotice({ error, retry }: { error: unknown; retry?: () => void }) {
  return error ? <Notice kind="error">{errorMessage(error)} {retry && <button className="text-link" onClick={retry}>Tentar de novo</button>}</Notice> : null;
}

export function Loading({ children = 'Carregando…' }: { children?: ReactNode }) {
  return <div className="loading" role="status"><LoaderCircle size={19} className="spinner" aria-hidden="true" /> {children}</div>;
}

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return <div className="empty"><PackageSearch size={30} aria-hidden="true" /><h3>{title}</h3>
    {children && <div>{children}</div>}{action}
  </div>;
}

export function Badge({ children, kind = 'neutral' }: { children: ReactNode; kind?: 'neutral' | 'good' | 'warm' | 'bad' }) {
  return <span className={`badge badge-${kind}`}>{children}</span>;
}



