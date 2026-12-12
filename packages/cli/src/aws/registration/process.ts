import { FAILURES, requestSchema, type ServiceFailure } from './protocol'
import { ServiceError } from './client'
import { execute } from './operations'
import { classifier, rejected } from '../child/classify'
import { serveChild, undispatched } from '../child/serve'

const generic = classifier({
  codes: FAILURES,
  refused: ['DOMAIN_NOT_ATTEMPTED'],
  fallback: 'DOMAIN_SERVICE_UNAVAILABLE',
})

serveChild({
  requestSchema,
  execute,
  classify: (error: unknown): ServiceFailure => {
    const failure = error instanceof ServiceError ? error.failure : generic(error)
    if (failure.certainty === 'rejected' || !undispatched()) {
      return failure
    }
    return error instanceof ServiceError ? { ...failure, certainty: 'rejected' } : rejected('DOMAIN_NOT_ATTEMPTED')
  },
  invalidRequest: 'DOMAIN_NOT_ATTEMPTED',
})
