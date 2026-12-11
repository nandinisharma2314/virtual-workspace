import { BadRequestException, Injectable, PipeTransform } from '@nestjs/common';
import { isValidId } from './validation.js';

/** Parses a route id; anything that can't be a row id is a 400 instead of a database error. */
@Injectable()
export class ParseIdPipe implements PipeTransform<string, number> {
  transform(value: string): number {
    const id = /^\d{1,10}$/.test(value) ? Number(value) : NaN;
    if (!isValidId(id)) {
      throw new BadRequestException('Invalid id');
    }
    return id;
  }
}
