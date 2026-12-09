import { useState, type FormEvent } from 'react'
import { useAuth } from '@/contexts/AuthContext'
import { getErrorMessage } from '@/api/client'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'

export function LoginPage() {
  const { login, signup, sessionExpired } = useAuth()
  const [isSignup, setIsSignup] = useState(false)
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    setError(null)
    setSubmitting(true)
    try {
      if (isSignup) {
        await signup({ email: email.trim(), password, name: name.trim() })
      } else {
        await login({ email: email.trim(), password })
      }
    } catch (err) {
      setError(getErrorMessage(err, isSignup ? 'Could not create account' : 'Could not sign in'))
      setSubmitting(false)
    }
  }

  const toggleMode = () => {
    setIsSignup((v) => !v)
    setError(null)
  }

  return (
    <div className="min-h-screen bg-background flex items-center justify-center p-4">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <span className="text-xl">💪</span>
            HealthRAG
          </CardTitle>
          <CardDescription>
            {isSignup ? 'Create your account' : 'Sign in to continue'}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-4">
            {sessionExpired && !error && (
              <p role="status" className="text-sm text-muted-foreground">
                Your session expired. Please sign in again.
              </p>
            )}
            {error && (
              <p role="alert" className="text-sm text-red-600">
                {error}
              </p>
            )}
            {isSignup && (
              <div className="space-y-1">
                <label htmlFor="name" className="text-sm font-medium">Name</label>
                <Input
                  id="name"
                  name="name"
                  type="text"
                  autoComplete="name"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </div>
            )}
            <div className="space-y-1">
              <label htmlFor="email" className="text-sm font-medium">Email</label>
              <Input
                id="email"
                name="email"
                type="email"
                inputMode="email"
                autoComplete="email"
                autoCapitalize="none"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="password" className="text-sm font-medium">Password</label>
              <Input
                id="password"
                name="password"
                type="password"
                autoComplete={isSignup ? 'new-password' : 'current-password'}
                required
                minLength={isSignup ? 8 : undefined}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
            <Button type="submit" className="w-full" disabled={submitting}>
              {submitting ? 'Please wait...' : isSignup ? 'Create account' : 'Sign in'}
            </Button>
            <Button type="button" variant="link" className="w-full" onClick={toggleMode} disabled={submitting}>
              {isSignup ? 'Already have an account? Sign in' : 'Need an account? Create one'}
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  )
}
