import { WebSocketGateway, WebSocketServer, OnGatewayConnection, OnGatewayDisconnect } from '@nestjs/websockets'
import { Server, Socket } from 'socket.io'
import { Logger } from '@nestjs/common'
import { JwtService } from '@nestjs/jwt'
import { ConfigService } from '@nestjs/config'
import { UserRole } from '@prisma/client'

interface AuthenticatedSocket extends Socket {
  data: {
    userId: string
    role: UserRole
  }
}

@WebSocketGateway({
  cors: {
    origin: '*',
    credentials: true,
  },
  namespace: '/notifications',
})
export class NotificationsGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer()
  server: Server

  private readonly logger = new Logger(NotificationsGateway.name)

  constructor(
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
  ) {}

  async handleConnection(client: AuthenticatedSocket): Promise<void> {
    try {
      const token = this.extractToken(client)
      if (!token) {
        this.logger.warn(`Client ${client.id} bị từ chối: Thiếu JWT Token`)
        client.disconnect()
        return
      }

      const payload = await this.jwtService.verifyAsync<{
        sub?: string
        id?: string
        role: UserRole
      }>(token, {
        secret: this.configService.get<string>('JWT_SECRET'),
      })

      const userId = payload.sub || payload.id
      const userRole = payload.role

      if (!userId) {
        client.disconnect()
        return
      }

      client.data = { userId, role: userRole }

      // Đưa user vào room cá nhân và room theo phân quyền
      await client.join(`user_${userId}`)
      if (userRole) {
        await client.join(`role_${userRole}`)
      }

      this.logger.log(`Socket kết nối: ${client.id} | User: ${userId} (${userRole})`)
    } catch (error: unknown) {
      const err = error as Error
      this.logger.error(`Handshake JWT lỗi với socket ${client.id}: ${err.message}`)
      client.disconnect()
    }
  }

  handleDisconnect(client: AuthenticatedSocket): void {
    this.logger.log(`Socket ngắt kết nối: ${client.id}`)
  }

  emitToUser(userId: string, data: any): void {
    this.server.to(`user_${userId}`).emit('notification:new', data)
  }

  emitToRole(role: UserRole, data: any): void {
    this.server.to(`role_${role}`).emit('notification:new', data)
  }

  private extractToken(client: Socket): string | null {
    if (client.handshake.auth?.token) {
      const token = client.handshake.auth.token as string
      return token.startsWith('Bearer ') ? token.slice(7) : token
    }

    const authHeader = client.handshake.headers?.authorization
    if (authHeader && authHeader.startsWith('Bearer ')) {
      return authHeader.split(' ')[1]
    }

    return null
  }
}
