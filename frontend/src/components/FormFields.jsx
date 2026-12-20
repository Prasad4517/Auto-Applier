import { Eye, EyeOff } from 'lucide-react'
import { useState } from 'react'

export function TextField({ label, name, type = 'text', value, onChange, placeholder, autoComplete, icon: Icon, required = true }) {
  return (
    <label className="field" htmlFor={name}>
      <span className="field-label">{label}</span>
      <span className="field-control">
        {Icon && <Icon className="field-icon" size={18} aria-hidden="true" />}
        <input
          id={name}
          name={name}
          type={type}
          value={value}
          onChange={onChange}
          placeholder={placeholder}
          autoComplete={autoComplete}
          required={required}
        />
      </span>
    </label>
  )
}

export function PasswordField({ label = 'Password', name = 'password', value, onChange, autoComplete = 'current-password', hint, minimumLength, placeholder = 'Your password' }) {
  const [visible, setVisible] = useState(false)
  return (
    <div className="field">
      <label className="field-label" htmlFor={name}>{label}</label>
      <span className="field-control">
        <input
          id={name}
          name={name}
          type={visible ? 'text' : 'password'}
          value={value}
          onChange={onChange}
          placeholder={placeholder}
          autoComplete={autoComplete}
          required
          minLength={minimumLength}
        />
        <button
          className="password-toggle"
          type="button"
          onClick={() => setVisible((current) => !current)}
          aria-label={visible ? 'Hide password' : 'Show password'}
        >
          {visible ? <EyeOff size={18} /> : <Eye size={18} />}
        </button>
      </span>
      {hint && <span className="field-hint">{hint}</span>}
    </div>
  )
}
