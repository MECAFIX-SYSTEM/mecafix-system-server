import 'dotenv/config' // Nạp biến môi trường từ .env
import { NestFactory } from '@nestjs/core'
import { ValidationPipe, Logger } from '@nestjs/common'
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger'
import { AppModule } from './app.module'
import { HttpExceptionFilter } from './common/filters/http-exception.filter'
import { TransformResponseInterceptor } from './common/interceptors/transform-response.interceptor'
try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('./local-dns')
} catch {
  // Bỏ qua khi chạy trên Render hoặc môi trường không có file local-dns
}

async function bootstrap() {
  const logger = new Logger('Bootstrap')
  const app = await NestFactory.create(AppModule)

  // Prefix toàn bộ endpoint
  app.setGlobalPrefix('api/v1')

  // Validation pipe
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: {
        enableImplicitConversion: true,
      },
    }),
  )

  // Global Filter & Interceptor xử lý lỗi và kiểu dữ liệu Decimal
  app.useGlobalFilters(new HttpExceptionFilter())
  app.useGlobalInterceptors(new TransformResponseInterceptor())

  // CORS
  app.enableCors({
    origin: true,
    methods: 'GET,HEAD,PUT,PATCH,POST,DELETE,OPTIONS',
    credentials: true,
  })

  // Swagger Documentation
  const config = new DocumentBuilder()
    .setTitle('MECAFIX Internal API')
    .setDescription('Hệ thống quản lý xưởng nhôm kính MECAFIX - Khảo sát, Bóc tách, Tối ưu cắt & Quyết toán')
    .setVersion('1.0')
    .addBearerAuth(
      {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        name: 'JWT',
        description: 'Dán Token Bearer vào đây',
        in: 'header',
      },
      'JWT-auth',
    )
    .build()

  const document = SwaggerModule.createDocument(app, config)
  SwaggerModule.setup('docs', app, document)

  // Đọc PORT trực tiếp từ process.env
  const port = Number(process.env.PORT) || 3000
  await app.listen(port)

  logger.log(`MECAFIX Server running at: http://localhost:${port}/api/v1`)
  logger.log(`Swagger Docs available at: http://localhost:${port}/docs`)
}

bootstrap().catch((err) => {
  new Logger('Bootstrap').error('Lỗi khi khởi động ứng dụng:', err)
  process.exit(1)
})
