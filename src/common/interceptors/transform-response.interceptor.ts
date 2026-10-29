/* eslint-disable @typescript-eslint/no-unsafe-argument */
/* eslint-disable @typescript-eslint/no-unsafe-member-access */
/* eslint-disable @typescript-eslint/no-unsafe-return */
/* eslint-disable @typescript-eslint/no-unsafe-assignment */
import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common'
import { Observable } from 'rxjs'
import { map } from 'rxjs/operators'
import { Prisma } from '@prisma/client'

@Injectable()
export class TransformResponseInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<any> {
    return next.handle().pipe(
      map((data) => ({
        success: true,
        data: this.convertDecimals(data),
      })),
    )
  }

  private convertDecimals(obj: any): any {
    if (obj === null || obj === undefined) return obj

    if (obj instanceof Prisma.Decimal) {
      return obj.toNumber()
    }

    if (obj && typeof obj === 'object' && typeof (obj as { toHexString?: unknown }).toHexString === 'function') {
      return String(obj)
    }

    if (Array.isArray(obj)) {
      return obj.map((item) => this.convertDecimals(item))
    }

    if (typeof obj === 'object' && !(obj instanceof Date)) {
      const converted: Record<string, any> = {}
      for (const key of Object.keys(obj)) {
        converted[key] = this.convertDecimals(obj[key])
      }
      return converted
    }

    return obj
  }
}
