import { forwardRef } from "react";

export const Button = forwardRef(function Button({ variant = "primary", className = "", ...props }, ref) {
  return (
    <button
      ref={ref}
      className={`button button-${variant} inline-flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet ${className}`}
      {...props}
    />
  );
});

export function Card({ className = "", children, ...props }) {
  return (
    <section className={`surface-card ${className}`} {...props}>
      {children}
    </section>
  );
}

export function Badge({ tone = "neutral", children, className = "" }) {
  return <span className={`badge badge-${tone} ${className}`}>{children}</span>;
}

export function EmptyState({ icon, title, description, action }) {
  return (
    <div className="empty-state">
      {icon && <div className="empty-icon">{icon}</div>}
      <h3>{title}</h3>
      {description && <p>{description}</p>}
      {action}
    </div>
  );
}
