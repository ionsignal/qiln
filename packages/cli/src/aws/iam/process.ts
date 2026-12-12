import { FAILURES, requestSchema } from './protocol'
import { classifier, rejected, uncertain } from '../child/classify'
import { serveChild } from '../child/serve'
import { execute } from './operations'

serveChild({
  requestSchema,
  execute,
  classify: classifier({
    codes: FAILURES,
    names: {
      EntityAlreadyExistsException: rejected('AWS_BOOTSTRAP_CONFLICT'),
      PasswordPolicyViolationException: rejected('AWS_BOOTSTRAP_PASSWORD_REJECTED'),
      NoSuchEntityException: uncertain('AWS_BOOTSTRAP_INSPECTION_FAILED'),
    },
  }),
  invalidRequest: 'AWS_PERMISSION_STATE_INVALID',
})
