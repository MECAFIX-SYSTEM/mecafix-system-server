/* eslint-disable @typescript-eslint/no-unsafe-argument */
/* eslint-disable @typescript-eslint/no-unsafe-return */
/* eslint-disable @typescript-eslint/no-unsafe-member-access */
/* eslint-disable @typescript-eslint/no-unsafe-assignment */
import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common'
import { map } from 'rxjs/operators'
import { UserRole } from '@prisma/client'

const SENSITIVE_FINANCIAL_FIELDS = [
  'costPricePerMeter',
  'costPrice',
  'materialCost',
  'laborCost',
  'siteExpenses',
  'actualGrossProfit',
  'totalCost',
]

@Injectable()
export class FinancialMaskInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler) {
    const request = context.switchToHttp().getRequest()
    const user = request.user

    return next.handle().pipe(
      map((data) => {
        if (!user || user.role === UserRole.SHOP_OWNER) {
          return data
        }
        return this.maskFields(data)
      }),
    )
  }

  private maskFields(payload: any): any {
    if (Array.isArray(payload)) {
      return payload.map((item) => this.maskFields(item))
    }
    if (payload !== null && typeof payload === 'object') {
      const sanitized = { ...payload }
      for (const field of SENSITIVE_FINANCIAL_FIELDS) {
        delete sanitized[field]
      }
      for (const key of Object.keys(sanitized)) {
        sanitized[key] = this.maskFields(sanitized[key])
      }
      return sanitized
    }
    return payload
  }
}
