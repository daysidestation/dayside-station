/** The largest copy of a picture its record names. */
export const pictureUrl = (record) => record?.imageUrl ?? record?.mediaUrl ?? record?.image ?? record?.thumbnail ?? null;
