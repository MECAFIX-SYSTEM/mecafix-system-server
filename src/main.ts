import { NestFactory } from '@nestjs/core'
import { ValidationPipe, Logger } from '@nestjs/common'
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger'
import { ConfigService } from '@nestjs/config'
import { AppModule } from './app.module'
import { HttpExceptionFilter } from './common/filters/http-exception.filter'
import { TransformResponseInterceptor } from './common/interceptors/transform-response.interceptor'

async function bootstrap() {
  const logger = new Logger('Bootstrap')
  const app = await NestFactory.create(AppModule)
  const configService = app.get(ConfigService)

  // Prefix toàn bộ endpoint
  app.setGlobalPrefix('api/v1')

  // Tự động kiểm tra dữ liệu đầu vào theo DTO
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

  // Bắt lỗi toàn cục
  app.useGlobalFilters(new HttpExceptionFilter())

  app.useGlobalInterceptors(new TransformResponseInterceptor())

  // Bật CORS cho môi trường nội bộ
  app.enableCors({
    origin: true,
    methods: 'GET,HEAD,PUT,PATCH,POST,DELETE,OPTIONS',
    credentials: true,
  })

  // Cấu hình Swagger Documentation
  const config = new DocumentBuilder()
    .setTitle('MECAFIX Internal API')
    .setDescription('Hệ thống quản trị sản xuất & điều hành xưởng nhôm kính MECAFIX')
    .setVersion('1.0')
    .addBearerAuth(
      {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        name: 'JWT',
        description: 'Nhập JWT Token tại đây',
        in: 'header',
      },
      'JWT-auth',
    )
    .build()

  const document = SwaggerModule.createDocument(app, config)
  SwaggerModule.setup('docs', app, document)

  const port = configService.get<number>('PORT') || 3000
  await app.listen(port)

  logger.log(`MECAFIX Server running at: http://localhost:${port}/api/v1`)
  logger.log(`Swagger Docs available at: http://localhost:${port}/docs`)
}

bootstrap().catch((err) => {
  new Logger('Bootstrap').error('Lỗi khi khởi động ứng dụng:', err)
  process.exit(1)
})
