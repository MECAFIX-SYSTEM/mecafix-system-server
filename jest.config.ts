// jest.config.ts
import type { Config } from 'jest'

const config: Config = {
  moduleFileExtensions: ['js', 'json', 'ts'],
  rootDir: 'src',
  testRegex: '.*\\.spec\\.ts$',
  transform: {
    '^.+\\.(t|j)s$': 'ts-jest',
  },
  collectCoverageFrom: [
    '**/*.(t|j)s',
    '!**/*.module.ts', // Bỏ qua các file module rỗng logic
    '!main.ts', // Bỏ qua file khởi chạy
    '!**/dto/**', // Bỏ qua DTO
    '!**/entities/**', // Bỏ qua Entity
  ],
  coverageDirectory: '../coverage',
  testEnvironment: 'node',

  // Map alias path @/ trỏ vào thư mục src
  moduleNameMapper: {
    '^@/(.*)$': '<rootDir>/$1',
  },
}

export default config
