import { IsEmail, IsNotEmpty, IsString } from 'class-validator';
import { Trim } from '../../common/validation.js';

export class LoginDto {
  @Trim()
  @IsNotEmpty()
  @IsEmail()
  email: string;

  @IsNotEmpty()
  @IsString()
  password: string;
}
